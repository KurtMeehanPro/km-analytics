import pathlib
root=pathlib.Path(__file__).resolve().parent
worker=(root/'worker.mjs').read_text()
dash=(root/'dashboard.mjs').read_text()
entry=(root/'km-worker.mjs').read_text()
assert worker.count('export default {')==1
worker=worker.replace('export default {','const flightWorker = {',1)
dash=dash.replace('export const REPORT_CSP','const REPORT_CSP',1).replace('export async function renderReport','async function renderReport',1)
entry='\n'.join(line for line in entry.splitlines() if not line.startswith('import '))
dest=root.parent/'dist'
dest.mkdir(exist_ok=True)
(dest/'worker.js').write_text('// Generated from reviewed local source; no credentials included.\n'+worker+'\n'+dash+'\n'+entry+'\n')
