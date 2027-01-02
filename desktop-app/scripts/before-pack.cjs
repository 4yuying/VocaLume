const { verifyBuild } = require('./build-provenance.cjs')

exports.default = async function beforePack(context) {
  verifyBuild(context.packager.projectDir)
  require('./mac-portaudio.cjs').configure(context)
  if (context.packager.platform.name === 'windows') {
    // This stages only the x64 recognizer binary and notices. Model files stay optional.
    await require('./stage-speech-win.cjs').stage(context.packager.projectDir)
  }
}
