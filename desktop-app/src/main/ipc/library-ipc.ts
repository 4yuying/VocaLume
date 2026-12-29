import { dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { AppContext } from '../app-context'
import { store } from '../store'
import { getMdmConfig } from '../mdm-config'
import { cancelStandby } from '../stream-recognizer'
import { importHaas, installModel, modelStatus, pauseModel, validChoice, verifySelection } from '../local-models'
import type { ModelLanguage, SpeechModel } from '../../model-catalog'

export function registerLibraryIpc(ctx:AppContext):void {
  const requireWindow=(event:IpcMainInvokeEvent):void=>{
    if(!ctx.mainWindow || event.sender!==ctx.mainWindow.webContents || event.senderFrame!==event.sender.mainFrame) {
      throw new Error('Open the Models panel in VocaLume.')
    }
  }
  function ensureIdle():void {
    // Internal recovery can initialize a replacement outside startPipeline().
    if(ctx.pipeline?.active || ctx.pipelineStarting || ctx.pipeline?.state === 'initializing' ||
        (ctx.pipeline?.sessionStartTime != null && ctx.pipeline.currentConfig?.selectedSpeech === 'qasr')) throw new Error('Stop captions first')
  }
  const status = (saved = store.get('speechSelections')) => ({
    ...modelStatus(saved), speechLocked: Boolean(getMdmConfig().lockedSttEngine)
  })
  ipcMain.handle('library-status',(e)=>{
    requireWindow(e)
    return status()
  })
  ipcMain.handle('library-install',async(e,id:unknown)=>{
    requireWindow(e)
    ensureIdle()
    await installModel(id)
    return status()
  })
  ipcMain.handle('library-import',async(e,id:unknown)=>{
    requireWindow(e)
    ensureIdle()
    const win = ctx.mainWindow
    if (!win || (id !== 'haas8' && id !== 'haas5') || !status().supported.includes(id)) {
      throw new Error('Unsupported model')
    }
    if (status().busy || status().installed.includes(id)) return status()
    const picked = await dialog.showOpenDialog(win,{
      properties:['openFile'],
      filters:[{name:'VocaLume · Haas-ja', extensions:process.platform === 'darwin' ? ['app','gguf'] : ['gguf']}]
    })
    requireWindow(e)
    if (picked.canceled || picked.filePaths.length !== 1) return status()
    ensureIdle()
    await importHaas(id,picked.filePaths[0]!)
    return status()
  })
  ipcMain.handle('library-pause',async(e,id:unknown)=>{
    requireWindow(e)
    ensureIdle()
    await pauseModel(id)
    return status()
  })
  const revisions = new Map<ModelLanguage, number>()
  ipcMain.handle('library-select',async (e,lang:ModelLanguage,id:SpeechModel|'auto')=>{
    requireWindow(e)
    ensureIdle()
    if(getMdmConfig().lockedSttEngine || !validChoice(lang,id))throw new Error('Model is unavailable')
    const revision = (revisions.get(lang) ?? 0) + 1
    revisions.set(lang, revision)
    if (id !== 'auto') await verifySelection(id)
    requireWindow(e)
    ensureIdle()
    if (revisions.get(lang) !== revision) return status()
    if (getMdmConfig().lockedSttEngine || !validChoice(lang,id)) throw new Error('Model is unavailable')
    const map={...store.get('speechSelections')}
    if(id==='auto')delete map[lang]
    else map[lang]=id
    if(lang==='ja')cancelStandby()
    store.set('speechSelections',map)
    return status(map)
  })
}
