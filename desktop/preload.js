// Runs beside the page: the room for the window buttons, and the list to choose a laser from.
const { contextBridge, ipcRenderer } = require('electron');
let box = null, list = null, note = null, slow = 0;
function showLasers() {
  if (!box) {
    box = document.createElement('dialog'); box.id = 'lasers';
    const h = document.createElement('h2'), row = document.createElement('div'), no = document.createElement('button');
    list = document.createElement('div'); note = document.createElement('p'); h.textContent = 'Choose your laser'; row.className = 'row'; no.className = 'btn'; no.textContent = 'Cancel'; no.onclick = () => box.close('');
    row.append(no); box.append(h, note, list, row); document.body.append(box);
    box.onclose = () => { clearTimeout(slow); ipcRenderer.send('laser', box.returnValue); };
  }
  if (box.open) return;
  list.replaceChildren(); note.textContent = 'Looking for lasers nearby…'; box.returnValue = ''; box.showModal();
  slow = setTimeout(() => { if (!list.children.length) note.textContent = 'Nothing found yet. Switch the laser on and turn on its Bluetooth. If macOS asked for Bluetooth access, allow it (System Settings ▸ Privacy & Security ▸ Bluetooth).'; }, 8000);
}
ipcRenderer.on('lasers', (e, devices) => {
  if (!box?.open) return ipcRenderer.send('laser', '');
  if (devices.length) note.textContent = 'Click the one you want to use.';
  for (const d of devices) {
    if ([...list.children].some(b => b.dataset.id === d.id)) continue;
    const b = document.createElement('button'); b.className = 'btn'; b.dataset.id = d.id; b.textContent = d.name || 'Laser without a name'; b.onclick = () => box.close(d.id); list.append(b);
  }
});
ipcRenderer.on('full-screen', (e, on) => document.documentElement.classList.toggle('full', on));
contextBridge.exposeInMainWorld('cotaDesktop', { showLasers, hideLasers: () => { if (box?.open) box.close(''); } });
addEventListener('DOMContentLoaded', () => {
  const css = document.createElement('style'); document.documentElement.classList.add('desktop');
  css.textContent = `#top{-webkit-app-region:drag}html:not(.full) #top{padding-left:88px}#top>*:not(.brand):not(.sp),#top .pop,dialog,#toast{-webkit-app-region:no-drag}#top .brand{user-select:none;-webkit-user-select:none}
    a[href="field.html"],a[href="field.html"]+span,a[href="field.html"]+div{display:none}
    #lasers{max-width:380px}#lasers>div:not(.row){display:flex;flex-direction:column;gap:6px;margin:10px 0}#lasers .row{display:flex;justify-content:flex-end;margin-top:12px}`;
  document.head.append(css);
});
