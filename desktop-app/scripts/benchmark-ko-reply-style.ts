/** Korean politeness of typed Chinese → Korean replies: current prompt vs. polite example pairs.
 *
 * From desktop-app/:
 *   npx esbuild scripts/benchmark-ko-reply-style.ts --bundle --platform=node --format=esm \
 *     --external:node-llama-cpp --outfile=node_modules/.cache/benchmark-ko-reply-style.mjs
 *   node node_modules/.cache/benchmark-ko-reply-style.mjs
 */
import { getLlama, LlamaCompletion } from 'node-llama-cpp'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildPlamo3Prompt } from '../src/main/plamo-3-prompt'

const MODEL = process.env.PLAMO_MODEL ?? join(homedir(), 'Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf')
const EXAMPLES = JSON.parse(process.env.EXAMPLES ?? '[]') as Array<{ source: string; translated: string }>
const SENTENCES = [
  '下次什麼時候開台？', '我第一次來', '辛苦了，晚安', '這場直播的來賓說得很清楚。', '我等一下會回來看直播。',
  '你今天玩得很開心呢', '謝謝你的回覆', '可以再唱一次那首歌嗎？', '我從台灣來看你的直播', '明天也要加油喔',
  '好期待下一次的企劃', '剛剛那一段太好笑了', '不好意思，我想問一下遊戲的名字', '我要去工作了，下次再見', '生日快樂！'
]
// A final clause that ends politely: 요, 니다, 니까, 세요, 죠, 네요 … (punctuation ignored).
const polite = (text: string) => /(요|니다|니까|죠|네요|세요|래요|까요|군요)[.!?~… ]*$/u.test(text.trim())

const llama = await getLlama()
const model = await llama.loadModel({ modelPath: MODEL })
const context = await model.createContext({ contextSize: 2048 })
const completion = new LlamaCompletion({ contextSequence: context.getSequence() })
const stop = [model.tokenize('<|plamo:tag|>', true), model.tokenize('<|plamo:bos|>', true)]

async function run(text: string, history: typeof EXAMPLES): Promise<string> {
  const prompt = await buildPlamo3Prompt(text, 'zh', 'ko', undefined, { history })
  const out = await completion.generateCompletion(prompt, { maxTokens: 96, temperature: 0, customStopTriggers: stop })
  return out.trim()
}
for (const [label, history] of [['current', []], ['examples', EXAMPLES]] as const) {
  let ok = 0
  console.log(`\n== ${label}`)
  for (const text of SENTENCES) {
    const korean = await run(text, history)
    if (polite(korean)) ok++
    console.log(`${polite(korean) ? 'POLITE' : 'casual'}  ${text}  →  ${korean}`)
  }
  console.log(`polite endings: ${ok}/${SENTENCES.length}`)
}
await context.dispose(); await model.dispose()
