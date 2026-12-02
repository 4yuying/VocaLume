// PP-OCRv6 pre/post-processing from Sakutto (https://github.com/jammaru/sakutto, MIT, commit b2c324c). See SAKUTTO-LICENSE.txt.

// sakutto/src/engine/ocr/ctc.ts
function outputShape(dims) {
  const shape = dims.length === 2 ? dims : dims.length === 3 && dims[0] === 1 ? dims.slice(1) : void 0;
  if (!shape)
    throw new RangeError("CTC output must have shape [time, classes] or [1, time, classes]");
  const timeSteps = shape[0];
  const classCount = shape[1];
  if (timeSteps === void 0 || !Number.isSafeInteger(timeSteps) || timeSteps <= 0) {
    throw new RangeError("CTC time dimension must be a positive integer");
  }
  if (classCount === void 0 || !Number.isSafeInteger(classCount) || classCount <= 1) {
    throw new RangeError("CTC class dimension must be an integer greater than one");
  }
  return { timeSteps, classCount };
}
function decodeCtcGreedy(output, dictionary, options = {}) {
  const { timeSteps, classCount } = outputShape(output.dims);
  if (output.data.length !== timeSteps * classCount) {
    throw new RangeError("CTC data length does not match its dimensions");
  }
  if (dictionary.some((symbol) => symbol.length === 0)) {
    throw new RangeError("CTC dictionary entries must not be empty");
  }
  const symbols = options.useSpaceChar ? [...dictionary, " "] : dictionary;
  const expectedClasses = symbols.length + 1;
  if (classCount !== expectedClasses) {
    throw new RangeError(`CTC output has ${classCount} classes; expected ${expectedClasses}`);
  }
  let text = "";
  let previous = 0;
  let confidence = 0;
  const symbolScores = [];
  const symbolIndices = [];
  for (let time = 0; time < timeSteps; time += 1) {
    let bestIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;
    const offset = time * classCount;
    for (let classIndex = 0; classIndex < classCount; classIndex += 1) {
      const score = output.data[offset + classIndex];
      if (score === void 0 || !Number.isFinite(score) || score < 0 || score > 1) {
        throw new RangeError(`CTC probability at time ${time}, class ${classIndex} is invalid`);
      }
      if (score > bestScore) {
        bestIndex = classIndex;
        bestScore = score;
      }
    }
    if (bestIndex !== 0 && bestIndex !== previous) {
      const symbol = symbols[bestIndex - 1];
      if (symbol === void 0) throw new RangeError("CTC class is missing from the dictionary");
      text += symbol;
      symbolScores.push(bestScore);
      symbolIndices.push(bestIndex);
      confidence += bestScore;
    }
    previous = bestIndex;
  }
  return {
    text,
    confidence: symbolScores.length === 0 ? 0 : confidence / symbolScores.length,
    symbolScores,
    symbolIndices
  };
}

// sakutto/src/engine/ocr/db.ts
var DEFAULT_DB_OPTIONS = Object.freeze({
  threshold: 0.3,
  boxThreshold: 0.6,
  unclipRatio: 1.5,
  minSize: 3,
  maxCandidates: 1e3,
  verticalRatio: 1.5
});
function assertUnitInterval(value, name) {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(`${name} must be a finite number between 0 and 1`);
  }
}
function assertPositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}
function cross(origin, a, b) {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
}
function convexHull(points) {
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  const unique = points.filter(
    (point, index) => index === 0 || point.x !== points[index - 1]?.x || point.y !== points[index - 1]?.y
  );
  if (unique.length <= 2) return unique;
  const lower = [];
  for (const point of unique) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2];
      const b = lower[lower.length - 1];
      if (a && b && cross(a, b, point) > 0) break;
      lower.pop();
    }
    lower.push(point);
  }
  const upper = [];
  for (let index = unique.length - 1; index >= 0; index -= 1) {
    const point = unique[index];
    if (!point) continue;
    while (upper.length >= 2) {
      const a = upper[upper.length - 2];
      const b = upper[upper.length - 1];
      if (a && b && cross(a, b, point) > 0) break;
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}
function minimumAreaQuad(hull) {
  if (hull.length < 3) throw new RangeError("A connected region must have a non-degenerate hull");
  let best;
  for (let index = 0; index < hull.length; index += 1) {
    const start = hull[index];
    const end = hull[(index + 1) % hull.length];
    if (!start || !end) continue;
    const edgeLength = Math.hypot(end.x - start.x, end.y - start.y);
    if (edgeLength === 0) continue;
    const ux = (end.x - start.x) / edgeLength;
    const uy = (end.y - start.y) / edgeLength;
    const vx2 = -uy;
    const vy2 = ux;
    let minU = Number.POSITIVE_INFINITY;
    let maxU = Number.NEGATIVE_INFINITY;
    let minV = Number.POSITIVE_INFINITY;
    let maxV = Number.NEGATIVE_INFINITY;
    for (const point2 of hull) {
      const u = point2.x * ux + point2.y * uy;
      const v = point2.x * vx2 + point2.y * vy2;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const width = maxU - minU;
    const height = maxV - minV;
    const area = width * height;
    if (best && area >= best.area) continue;
    const centerU = (minU + maxU) / 2;
    const centerV = (minV + maxV) / 2;
    best = {
      area,
      centerX: centerU * ux + centerV * vx2,
      centerY: centerU * uy + centerV * vy2,
      ux,
      uy,
      width,
      height
    };
  }
  if (!best) throw new RangeError("A connected region must have a non-degenerate bounding box");
  const vx = -best.uy;
  const vy = best.ux;
  const halfWidth = best.width / 2;
  const halfHeight = best.height / 2;
  const point = (u, v) => ({
    x: best.centerX + u * best.ux + v * vx,
    y: best.centerY + u * best.uy + v * vy
  });
  return orderQuad([
    point(-halfWidth, -halfHeight),
    point(halfWidth, -halfHeight),
    point(halfWidth, halfHeight),
    point(-halfWidth, halfHeight)
  ]);
}
function orderQuad(points) {
  if (points.length !== 4 || points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    throw new RangeError("A quad must contain four finite points");
  }
  const center = points.reduce(
    (sum, point) => ({ x: sum.x + point.x / 4, y: sum.y + point.y / 4 }),
    {
      x: 0,
      y: 0
    }
  );
  const clockwise = [...points].sort((a, b) => {
    const angle = Math.atan2(a.y - center.y, a.x - center.x) - Math.atan2(b.y - center.y, b.x - center.x);
    return angle || a.x - b.x || a.y - b.y;
  });
  let start = 0;
  for (let index = 1; index < clockwise.length; index += 1) {
    const point = clockwise[index];
    const first = clockwise[start];
    if (!point || !first) continue;
    if (point.x + point.y < first.x + first.y || point.x + point.y === first.x + first.y && point.x < first.x) {
      start = index;
    }
  }
  const ordered = clockwise.map((_, index) => clockwise[(start + index) % 4]);
  if (ordered.length !== 4 || ordered.some((point) => !point)) {
    throw new RangeError("Unable to order quadrilateral");
  }
  return ordered;
}
function quadSides(quad) {
  const [topLeft, topRight, bottomRight, bottomLeft] = quad;
  const width = (Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y) + Math.hypot(bottomRight.x - bottomLeft.x, bottomRight.y - bottomLeft.y)) / 2;
  const height = (Math.hypot(bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y) + Math.hypot(bottomRight.x - topRight.x, bottomRight.y - topRight.y)) / 2;
  return { width, height };
}
function unclipQuad(quad, ratio) {
  if (ratio === 0) return quad;
  const { width, height } = quadSides(quad);
  const perimeter = 2 * (width + height);
  if (perimeter === 0) return quad;
  const distance2 = width * height * ratio / perimeter;
  const [topLeft, topRight, , bottomLeft] = quad;
  const topLength = Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y);
  const sideLength = Math.hypot(bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y);
  if (topLength === 0 || sideLength === 0) return quad;
  const ux = (topRight.x - topLeft.x) / topLength;
  const uy = (topRight.y - topLeft.y) / topLength;
  const vx = (bottomLeft.x - topLeft.x) / sideLength;
  const vy = (bottomLeft.y - topLeft.y) / sideLength;
  const center = quad.reduce((sum, point2) => ({ x: sum.x + point2.x / 4, y: sum.y + point2.y / 4 }), {
    x: 0,
    y: 0
  });
  const halfWidth = width / 2 + distance2;
  const halfHeight = height / 2 + distance2;
  const point = (u, v) => ({
    x: center.x + u * ux + v * vx,
    y: center.y + u * uy + v * vy
  });
  return orderQuad([
    point(-halfWidth, -halfHeight),
    point(halfWidth, -halfHeight),
    point(halfWidth, halfHeight),
    point(-halfWidth, halfHeight)
  ]);
}
function toOriginalPoint(point, map, options) {
  const transform = options.transform;
  const hasOriginalSize = options.originalWidth !== void 0 || options.originalHeight !== void 0;
  if (transform && hasOriginalSize) {
    throw new RangeError("Specify either transform or original dimensions, not both");
  }
  if (transform) {
    assertPositiveInteger(transform.originalWidth, "transform.originalWidth");
    assertPositiveInteger(transform.originalHeight, "transform.originalHeight");
    if (!(transform.scaleX > 0) || !(transform.scaleY > 0)) {
      throw new RangeError("Coordinate transform scales must be positive");
    }
    return {
      x: Math.min(
        transform.originalWidth,
        Math.max(0, (point.x - transform.offsetX) / transform.scaleX)
      ),
      y: Math.min(
        transform.originalHeight,
        Math.max(0, (point.y - transform.offsetY) / transform.scaleY)
      )
    };
  }
  if (hasOriginalSize) {
    const width = options.originalWidth;
    const height = options.originalHeight;
    if (width === void 0 || height === void 0) {
      throw new RangeError("Both originalWidth and originalHeight are required");
    }
    assertPositiveInteger(width, "originalWidth");
    assertPositiveInteger(height, "originalHeight");
    return {
      x: Math.min(width, Math.max(0, point.x * width / map.width)),
      y: Math.min(height, Math.max(0, point.y * height / map.height))
    };
  }
  return point;
}
function validateOptions(options) {
  const resolved = {
    threshold: options.threshold ?? DEFAULT_DB_OPTIONS.threshold,
    boxThreshold: options.boxThreshold ?? DEFAULT_DB_OPTIONS.boxThreshold,
    unclipRatio: options.unclipRatio ?? DEFAULT_DB_OPTIONS.unclipRatio,
    minSize: options.minSize ?? DEFAULT_DB_OPTIONS.minSize,
    maxCandidates: options.maxCandidates ?? DEFAULT_DB_OPTIONS.maxCandidates,
    verticalRatio: options.verticalRatio ?? DEFAULT_DB_OPTIONS.verticalRatio
  };
  assertUnitInterval(resolved.threshold, "threshold");
  assertUnitInterval(resolved.boxThreshold, "boxThreshold");
  if (!Number.isFinite(resolved.unclipRatio) || resolved.unclipRatio < 0) {
    throw new RangeError("unclipRatio must be a non-negative finite number");
  }
  if (!Number.isFinite(resolved.minSize) || resolved.minSize < 0) {
    throw new RangeError("minSize must be a non-negative finite number");
  }
  if (!Number.isSafeInteger(resolved.maxCandidates) || resolved.maxCandidates < 0) {
    throw new RangeError("maxCandidates must be a non-negative integer");
  }
  if (!Number.isFinite(resolved.verticalRatio) || resolved.verticalRatio <= 0) {
    throw new RangeError("verticalRatio must be a positive finite number");
  }
  return resolved;
}
function decodeDbProbabilityMap(map, options = {}) {
  assertPositiveInteger(map.width, "map.width");
  assertPositiveInteger(map.height, "map.height");
  if (map.data.length !== map.width * map.height) {
    throw new RangeError("Probability-map data length does not match its dimensions");
  }
  for (let index = 0; index < map.data.length; index += 1) {
    const value = map.data[index];
    if (value === void 0) throw new RangeError("Probability-map data is incomplete");
    assertUnitInterval(value, `probability at index ${index}`);
  }
  const resolved = validateOptions(options);
  if (resolved.maxCandidates === 0) return [];
  const size = map.width * map.height;
  const visited = new Uint8Array(size);
  const candidates = [];
  let sequence = 0;
  for (let start = 0; start < size; start += 1) {
    const initial = map.data[start];
    if (visited[start] || initial === void 0 || initial <= resolved.threshold) continue;
    const stack = [start];
    const pixels = [];
    const boundaryPoints = [];
    let confidence = 0;
    visited[start] = 1;
    while (stack.length > 0) {
      const pixel2 = stack.pop();
      if (pixel2 === void 0) break;
      pixels.push(pixel2);
      const value = map.data[pixel2];
      if (value !== void 0) confidence += value;
      const x = pixel2 % map.width;
      const y = Math.floor(pixel2 / map.width);
      let boundary = false;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= map.width || ny < 0 || ny >= map.height) {
            boundary = true;
            continue;
          }
          const neighbour = ny * map.width + nx;
          const probability = map.data[neighbour];
          if (probability === void 0 || probability <= resolved.threshold) {
            boundary = true;
          } else if (!visited[neighbour]) {
            visited[neighbour] = 1;
            stack.push(neighbour);
          }
        }
      }
      if (boundary) {
        boundaryPoints.push({ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }, { x, y: y + 1 });
      }
    }
    const meanConfidence = confidence / pixels.length;
    if (meanConfidence < resolved.boxThreshold) continue;
    const hull = convexHull(boundaryPoints);
    const box = minimumAreaQuad(hull);
    const { width, height } = quadSides(box);
    if (Math.min(width, height) < resolved.minSize) continue;
    const expanded = unclipQuad(box, resolved.unclipRatio);
    const original = expanded.map(
      (point) => toOriginalPoint(point, map, options)
    );
    candidates.push({ quad: original, confidence: meanConfidence, sequence });
    sequence += 1;
  }
  const selected = candidates.sort((a, b) => b.confidence - a.confidence || a.sequence - b.sequence).slice(0, resolved.maxCandidates).sort((a, b) => {
    const aTop = Math.min(...a.quad.map((point) => point.y));
    const bTop = Math.min(...b.quad.map((point) => point.y));
    const aLeft = Math.min(...a.quad.map((point) => point.x));
    const bLeft = Math.min(...b.quad.map((point) => point.x));
    return aTop - bTop || aLeft - bLeft || a.sequence - b.sequence;
  });
  return selected.map((candidate) => {
    const { width, height } = quadSides(candidate.quad);
    return {
      quad: candidate.quad,
      confidence: candidate.confidence,
      vertical: height / Math.max(width, Number.EPSILON) >= resolved.verticalRatio
    };
  });
}

// sakutto/src/engine/ocr/image.ts
var PP_OCR_DET_NORMALIZATION = Object.freeze({
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225]
});
var PP_OCR_REC_NORMALIZATION = Object.freeze({
  mean: [0.5, 0.5, 0.5],
  std: [0.5, 0.5, 0.5]
});
var DEFAULT_RECOGNITION_HEIGHT = 48;
var DEFAULT_RECOGNITION_MAX_WIDTH = 4096;
var DEFAULT_DETECTION_MAX_SIDE = 960;
var DEFAULT_DETECTION_MULTIPLE = 32;
function assertPositiveInteger2(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}
function validateImage(image) {
  assertPositiveInteger2(image.width, "image.width");
  assertPositiveInteger2(image.height, "image.height");
  if (image.data.length !== image.width * image.height * 4) {
    throw new RangeError("RGBA data length does not match image dimensions");
  }
}
function validateNormalization(config) {
  if (config.mean.length !== 3 || config.std.length !== 3) {
    throw new RangeError("Normalization mean and std must contain three channels");
  }
  for (let channel = 0; channel < 3; channel += 1) {
    const mean = config.mean[channel];
    const std = config.std[channel];
    if (mean === void 0 || !Number.isFinite(mean)) {
      throw new RangeError("Normalization mean must contain finite numbers");
    }
    if (std === void 0 || !Number.isFinite(std) || std <= 0) {
      throw new RangeError("Normalization std must contain positive finite numbers");
    }
  }
}
function pixel(image, x, y) {
  if (x < 0 || x >= image.width || y < 0 || y >= image.height) return [0, 0, 0];
  const offset = (y * image.width + x) * 4;
  return [image.data[offset] ?? 0, image.data[offset + 1] ?? 0, image.data[offset + 2] ?? 0];
}
function sampleRgb(image, x, y) {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const fx = x - left;
  const fy = y - top;
  const topLeft = pixel(image, left, top);
  const topRight = pixel(image, left + 1, top);
  const bottomLeft = pixel(image, left, top + 1);
  const bottomRight = pixel(image, left + 1, top + 1);
  return [0, 1, 2].map((channel) => {
    const topValue = (topLeft[channel] ?? 0) * (1 - fx) + (topRight[channel] ?? 0) * fx;
    const bottomValue = (bottomLeft[channel] ?? 0) * (1 - fx) + (bottomRight[channel] ?? 0) * fx;
    return topValue * (1 - fy) + bottomValue * fy;
  });
}
function putNormalized(target, pixelOffset, planeSize, rgb, normalization) {
  for (let channel = 0; channel < 3; channel += 1) {
    const mean = normalization.mean[channel];
    const std = normalization.std[channel];
    if (mean === void 0 || std === void 0)
      throw new RangeError("Invalid normalization config");
    target[pixelOffset + channel * planeSize] = ((rgb[channel] ?? 0) / 255 - mean) / std;
  }
}
function preprocessDetection(image, options = {}) {
  validateImage(image);
  const normalization = {
    mean: options.mean ?? PP_OCR_DET_NORMALIZATION.mean,
    std: options.std ?? PP_OCR_DET_NORMALIZATION.std
  };
  validateNormalization(normalization);
  const maxSide = options.maxSide ?? DEFAULT_DETECTION_MAX_SIDE;
  const multiple = options.multiple ?? DEFAULT_DETECTION_MULTIPLE;
  assertPositiveInteger2(maxSide, "maxSide");
  assertPositiveInteger2(multiple, "multiple");
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const resizedWidth = Math.max(1, Math.round(image.width * scale));
  const resizedHeight = Math.max(1, Math.round(image.height * scale));
  const width = Math.ceil(resizedWidth / multiple) * multiple;
  const height = Math.ceil(resizedHeight / multiple) * multiple;
  const planeSize = width * height;
  const data = new Float32Array(planeSize * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rgb = x < resizedWidth && y < resizedHeight ? sampleRgb(
        image,
        (x + 0.5) * (image.width / resizedWidth) - 0.5,
        (y + 0.5) * (image.height / resizedHeight) - 0.5
      ) : [0, 0, 0];
      putNormalized(data, y * width + x, planeSize, rgb, normalization);
    }
  }
  return {
    tensor: { data, dims: [1, 3, height, width] },
    transform: {
      originalWidth: image.width,
      originalHeight: image.height,
      scaleX: resizedWidth / image.width,
      scaleY: resizedHeight / image.height,
      offsetX: 0,
      offsetY: 0
    }
  };
}
function preprocessRecognition(image, options = {}) {
  validateImage(image);
  const normalization = {
    mean: options.mean ?? PP_OCR_REC_NORMALIZATION.mean,
    std: options.std ?? PP_OCR_REC_NORMALIZATION.std
  };
  validateNormalization(normalization);
  const height = options.height ?? DEFAULT_RECOGNITION_HEIGHT;
  const maxWidth = options.maxWidth ?? DEFAULT_RECOGNITION_MAX_WIDTH;
  assertPositiveInteger2(height, "height");
  assertPositiveInteger2(maxWidth, "maxWidth");
  const naturalWidth = Math.max(1, Math.ceil(image.width * height / image.height));
  const width = Math.min(maxWidth, naturalWidth);
  const resizedWidth = width;
  const resizedHeight = height;
  const xOffset = 0;
  const yOffset = 0;
  const planeSize = width * height;
  const data = new Float32Array(planeSize * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceX = x - xOffset;
      const sourceY = y - yOffset;
      const rgb = sourceX >= 0 && sourceX < resizedWidth && sourceY >= 0 && sourceY < resizedHeight ? sampleRgb(
        image,
        (sourceX + 0.5) * (image.width / resizedWidth) - 0.5,
        (sourceY + 0.5) * (image.height / resizedHeight) - 0.5
      ) : [0, 0, 0];
      putNormalized(data, y * width + x, planeSize, rgb, normalization);
    }
  }
  return { data, dims: [1, 3, height, width] };
}
function distance(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}
function quadDimensions(quad) {
  const [topLeft, topRight, bottomRight, bottomLeft] = quad;
  return {
    width: Math.max(distance(topLeft, topRight), distance(bottomLeft, bottomRight)),
    height: Math.max(distance(topLeft, bottomLeft), distance(topRight, bottomRight))
  };
}
function isVerticalQuad(quad, ratio = 1.5) {
  if (!Number.isFinite(ratio) || ratio <= 0)
    throw new RangeError("Vertical ratio must be positive");
  const { width, height } = quadDimensions(quad);
  return height / Math.max(width, Number.EPSILON) >= ratio;
}
function cropRotatedQuad(image, inputQuad) {
  validateImage(image);
  const quad = orderQuad(inputQuad);
  const dimensions = quadDimensions(quad);
  const width = Math.max(1, Math.round(dimensions.width));
  const height = Math.max(1, Math.round(dimensions.height));
  if (!Number.isFinite(dimensions.width + dimensions.height) || Math.min(dimensions.width, dimensions.height) <= 0) {
    throw new RangeError("Cannot crop a degenerate quadrilateral");
  }
  const data = new Uint8ClampedArray(width * height * 4);
  const [topLeft, topRight, bottomRight, bottomLeft] = quad;
  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) / width;
      const topX = topLeft.x + (topRight.x - topLeft.x) * u;
      const topY = topLeft.y + (topRight.y - topLeft.y) * u;
      const bottomX = bottomLeft.x + (bottomRight.x - bottomLeft.x) * u;
      const bottomY = bottomLeft.y + (bottomRight.y - bottomLeft.y) * u;
      const sourceX = topX + (bottomX - topX) * v - 0.5;
      const sourceY = topY + (bottomY - topY) * v - 0.5;
      const left = Math.floor(sourceX);
      const top = Math.floor(sourceY);
      const fx = sourceX - left;
      const fy = sourceY - top;
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        const read = (px, py) => {
          if (px < 0 || px >= image.width || py < 0 || py >= image.height) return 0;
          return image.data[(py * image.width + px) * 4 + channel] ?? 0;
        };
        const topValue = read(left, top) * (1 - fx) + read(left + 1, top) * fx;
        const bottomValue = read(left, top + 1) * (1 - fx) + read(left + 1, top + 1) * fx;
        data[offset + channel] = topValue * (1 - fy) + bottomValue * fy;
      }
    }
  }
  return { data, width, height };
}
function rotateCounterClockwise(image) {
  const data = new Uint8ClampedArray(image.data.length);
  const width = image.height;
  const height = image.width;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const source = (y * image.width + x) * 4;
      const destination = ((image.width - 1 - x) * width + y) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        data[destination + channel] = image.data[source + channel] ?? 0;
      }
    }
  }
  return { data, width, height };
}
function cropForRecognition(image, quad, verticalRatio = 1.5) {
  const vertical = isVerticalQuad(quad, verticalRatio);
  const crop = cropRotatedQuad(image, quad);
  return { image: vertical ? rotateCounterClockwise(crop) : crop, vertical };
}

// sakutto/src/engine/ocr/order.ts
function regionBounds(quad) {
  const xs = quad.map((point) => point.x);
  const ys = quad.map((point) => point.y);
  if ([...xs, ...ys].some((value) => !Number.isFinite(value))) {
    throw new RangeError("Reading-order quads must contain finite coordinates");
  }
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  return {
    left,
    right,
    top,
    bottom,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
    width: right - left,
    height: bottom - top
  };
}
function average(values) {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}
function belongsToLine(entry, line, orientation, tolerance) {
  if (orientation === "horizontal") {
    const lineCenter2 = average(line.map((item) => item.bounds.centerY));
    const lineHeight = average(line.map((item) => item.bounds.height));
    const drift2 = Math.abs(entry.bounds.centerY - lineCenter2);
    const allowed2 = Math.max(lineHeight, entry.bounds.height, 1) * tolerance;
    const overlap2 = Math.min(entry.bounds.bottom, ...line.map((item) => item.bounds.bottom)) - Math.max(entry.bounds.top, ...line.map((item) => item.bounds.top));
    return drift2 <= allowed2 && overlap2 >= -allowed2 ? drift2 / allowed2 : Number.POSITIVE_INFINITY;
  }
  const lineCenter = average(line.map((item) => item.bounds.centerX));
  const lineWidth = average(line.map((item) => item.bounds.width));
  const drift = Math.abs(entry.bounds.centerX - lineCenter);
  const allowed = Math.max(lineWidth, entry.bounds.width, 1) * tolerance;
  const overlap = Math.min(entry.bounds.right, ...line.map((item) => item.bounds.right)) - Math.max(entry.bounds.left, ...line.map((item) => item.bounds.left));
  return drift <= allowed && overlap >= -allowed ? drift / allowed : Number.POSITIVE_INFINITY;
}
function assignHorizontalColumns(entries) {
  if (entries.length < 4) return;
  const sorted = [...entries].sort((a, b) => a.bounds.centerX - b.bounds.centerX);
  const widths = sorted.map((entry) => entry.bounds.width).sort((a, b) => a - b);
  const medianWidth = widths[Math.floor(widths.length / 2)] ?? 1;
  let split = -1;
  let largestGap = 0;
  for (let index = 1; index < sorted.length; index++) {
    const previous = sorted[index - 1];
    const next = sorted[index];
    if (!previous || !next) continue;
    const gap = next.bounds.centerX - previous.bounds.centerX;
    if (gap > largestGap) {
      largestGap = gap;
      split = index;
    }
  }
  if (split < 2 || sorted.length - split < 2 || largestGap < Math.max(40, medianWidth * 0.75)) {
    return;
  }
  const left = sorted.slice(0, split);
  const right = sorted.slice(split);
  const gutter = Math.min(...right.map((entry) => entry.bounds.left)) - Math.max(...left.map((entry) => entry.bounds.right));
  if (gutter <= 0) return;
  const leftTop = Math.min(...left.map((entry) => entry.bounds.top));
  const rightTop = Math.min(...right.map((entry) => entry.bounds.top));
  const leftBottom = Math.max(...left.map((entry) => entry.bounds.bottom));
  const rightBottom = Math.max(...right.map((entry) => entry.bounds.bottom));
  const overlap = Math.min(leftBottom, rightBottom) - Math.max(leftTop, rightTop);
  if (overlap <= 0) return;
  for (const entry of left) entry.column = 1;
  for (const entry of right) entry.column = 2;
}
function groupReadingLines(regions, options = {}) {
  const tolerance = options.lineTolerance ?? 0.6;
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new RangeError("lineTolerance must be a positive finite number");
  }
  const requested = options.orientation ?? "auto";
  if (requested !== "auto" && requested !== "horizontal" && requested !== "vertical") {
    throw new RangeError("Unknown reading orientation");
  }
  const entries = regions.map((item, index) => ({
    item,
    index,
    column: 0,
    bounds: regionBounds(item.quad)
  }));
  const effectiveOrientation = (entry) => requested !== "auto" ? requested : entry.item.vertical ?? isVerticalQuad(entry.item.quad, options.verticalRatio) ? "vertical" : "horizontal";
  const lines = [];
  for (const orientation of ["horizontal", "vertical"]) {
    const subset = entries.filter((entry) => effectiveOrientation(entry) === orientation);
    if (subset.length === 0) continue;
    if (orientation === "horizontal") assignHorizontalColumns(subset);
    subset.sort(
      (a, b) => orientation === "horizontal" ? a.column - b.column || a.bounds.centerY - b.bounds.centerY || a.bounds.left - b.bounds.left || a.index - b.index : b.bounds.centerX - a.bounds.centerX || a.bounds.top - b.bounds.top || a.index - b.index
    );
    const grouped = [];
    for (const entry of subset) {
      let bestLine = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let index = 0; index < grouped.length; index += 1) {
        const line = grouped[index];
        if (!line || line[0]?.column !== entry.column) continue;
        const distance2 = belongsToLine(entry, line, orientation, tolerance);
        if (distance2 < bestDistance) {
          bestDistance = distance2;
          bestLine = index;
        }
      }
      if (bestLine < 0) grouped.push([entry]);
      else grouped[bestLine]?.push(entry);
    }
    for (const line of grouped) {
      line.sort(
        (a, b) => orientation === "horizontal" ? a.bounds.left - b.bounds.left || a.bounds.top - b.bounds.top || a.index - b.index : a.bounds.top - b.bounds.top || b.bounds.right - a.bounds.right || a.index - b.index
      );
    }
    for (const line of grouped) lines.push({ line, orientation });
  }
  const span = (line) => ({
    top: Math.min(...line.map((entry) => entry.bounds.top)),
    bottom: Math.max(...line.map((entry) => entry.bounds.bottom)),
    left: Math.min(...line.map((entry) => entry.bounds.left)),
    centerX: average(line.map((entry) => entry.bounds.centerX)),
    centerY: average(line.map((entry) => entry.bounds.centerY))
  });
  lines.sort((a, b) => {
    if (a.orientation === b.orientation) {
      const aSpan = span(a.line);
      const bSpan = span(b.line);
      const column = (a.line[0]?.column ?? 0) - (b.line[0]?.column ?? 0);
      if (column !== 0) return column;
      return a.orientation === "horizontal" ? aSpan.centerY - bSpan.centerY || aSpan.left - bSpan.left : bSpan.centerX - aSpan.centerX || aSpan.top - bSpan.top;
    }
    const horizontal = a.orientation === "horizontal" ? a : b;
    const vertical = a.orientation === "horizontal" ? b : a;
    const h = span(horizontal.line);
    const v = span(vertical.line);
    const order = h.centerY < v.top ? -1 : h.centerY > v.bottom ? 1 : v.centerX - h.centerX;
    return a.orientation === "horizontal" ? order : -order;
  });
  return lines.map(({ line, orientation }) => ({
    orientation,
    items: line.map((entry) => entry.item),
    indices: line.map((entry) => entry.index)
  }));
}

// sakutto/src/engine/ocr/pipeline.ts
function throwIfOcrAborted(signal) {
  if (!signal?.aborted) return;
  if (signal.reason !== void 0) throw signal.reason;
  const error = new Error("OCR operation was aborted");
  error.name = "AbortError";
  throw error;
}
function yieldToEventLoop() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
var OcrPipeline = class {
  #config;
  constructor(config) {
    this.#config = config;
  }
  async run(image, signal) {
    throwIfOcrAborted(signal);
    const yieldBetweenRuns = this.#config.yieldBetweenRuns ?? yieldToEventLoop;
    const phaseStart = performance.now();
    const mark = (phase, since = phaseStart) => {
      this.#config.onPhase?.(phase, performance.now() - since);
    };
    const detectionInput = preprocessDetection(
      image,
      this.#config.detectionPreprocess ?? PP_OCR_DET_NORMALIZATION
    );
    mark("preprocess-detection");
    throwIfOcrAborted(signal);
    const detectStart = performance.now();
    const probabilityMap = await this.#config.runner.detect(detectionInput.tensor, signal);
    mark("detect", detectStart);
    throwIfOcrAborted(signal);
    const boxesStart = performance.now();
    const detections = decodeDbProbabilityMap(probabilityMap, {
      ...this.#config.detection,
      transform: detectionInput.transform
    });
    mark("decode-boxes", boxesStart);
    const recognizeStart = performance.now();
    const regions = [];
    for (const detection of detections) {
      await yieldBetweenRuns();
      throwIfOcrAborted(signal);
      const crop = cropForRecognition(image, detection.quad, this.#config.detection?.verticalRatio);
      const recognitionInput = preprocessRecognition(
        crop.image,
        this.#config.recognitionPreprocess ?? PP_OCR_REC_NORMALIZATION
      );
      throwIfOcrAborted(signal);
      const output = await this.#config.runner.recognize(recognitionInput, signal);
      throwIfOcrAborted(signal);
      const decoded = decodeCtcGreedy(output, this.#config.dictionary, {
        useSpaceChar: this.#config.useSpaceChar ?? false
      });
      regions.push({
        ...detection,
        vertical: crop.vertical,
        text: decoded.text,
        recognitionConfidence: decoded.confidence,
        symbolScores: decoded.symbolScores
      });
      this.#config.onRegions?.(regions.length);
    }
    mark("recognize", recognizeStart);
    const decodeStart = performance.now();
    throwIfOcrAborted(signal);
    mark("decode-text", decodeStart);
    const orderStart = performance.now();
    const lines = groupReadingLines(regions, this.#config.readingOrder);
    mark("reading-order", orderStart);
    const lineTexts = lines.map((line) => {
      const separator = line.orientation === "horizontal" ? " " : "";
      return line.items.map((region) => region.text).filter((text) => text.length > 0).join(separator);
    });
    return {
      regions: lines.flatMap((line) => line.items),
      lines,
      text: lineTexts.filter((text) => text.length > 0).join("\n")
    };
  }
};
export {
  DEFAULT_RECOGNITION_MAX_WIDTH,
  OcrPipeline
};
