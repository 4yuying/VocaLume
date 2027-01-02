import { expect, it } from 'vitest'
import { canOverlapTabStartup } from './tab-start'

const base: Parameters<typeof canOverlapTabStartup>[0] = {
  owner: 'extension', source: 'ja', platform: 'darwin', arch: 'arm64',
  config: {mode:'cascade', sttEngineId:'haas-ja-fast', translatorEngineId:'plamo-3'},
  overlap: true, restricted: false, speechReady: true, textReady: true
}
it('requires an actual native tab and an installed, unthrottled offline pair', () => {
  expect(canOverlapTabStartup(base)).toBe(true)
  for (const change of [{source:'en'}, {owner:'app'}, {owner:'file'}, {platform:'linux'},
    {arch:'x64'}, {overlap:false}, {speechReady:false}, {textReady:false}, {restricted:true}]) {
    expect(canOverlapTabStartup({...base,...change})).toBe(false)
  }
  for(const change of [{sttEngineId:'haas-ja-recommended'}, {sttEngineId:'whisper-local'},
    {translatorEngineId:'transcription-only'}, {translatorEngineId:'hunyuan-mt-3'}, {translatorEngineId:'google'}]) {
    expect(canOverlapTabStartup({...base,config:{...base.config,...change}})).toBe(false)
  }
})
