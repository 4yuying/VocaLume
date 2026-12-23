// Prints Sakutto 1.15.2 token estimates for a JSON array of strings (stdin).
import {estimateTokens} from '/Volumes/VLWeb471/upstream/packages/core/src/engine/text/tokens.ts'
import {readFileSync} from 'node:fs'
console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(s=>estimateTokens(s))))
