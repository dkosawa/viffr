const name = document.getElementById('name');
name.textContent = window.VIFFR_BRANDING.productName;
if (window.viffrVersions?.desktop) document.getElementById('desktop-version').textContent = `Desktop ${window.viffrVersions.desktop}`;
document.title = window.VIFFR_BRANDING.productName;
document.getElementById('tagline').textContent = window.VIFFR_BRANDING.tagline;
const form = document.getElementById('connection');
const port = document.getElementById('port');
const button = document.getElementById('connect');
const status = document.getElementById('status');
const heading = document.getElementById('heading');
const hint = document.getElementById('hint');
try { port.value = localStorage.getItem('viffr.desktop.local-port') || '5173'; } catch { /* Storage is optional for connection preferences. */ }
async function connectLocal() {
  if (!form.reportValidity() || button.disabled) return;
  const localPort = Number(port.value);
  button.disabled = true; port.disabled = true; button.textContent = 'Connecting…';
  heading.textContent = 'Opening Viffr…';
  status.classList.remove('error');
  hint.hidden = true;
  let stage = `Checking for Viffr on port ${localPort}…`;
  status.textContent = stage;
  const slow = setTimeout(() => {
    hint.textContent = `Setup is taking longer than usual. You can check http://localhost:${localPort} in a browser on this computer. If the Viffr dashboard opens, you can use it there.`;
    hint.hidden = false;
  }, 30000);
  try {
    const url = await window.viffrDesktop.connect(localPort, message => {
      stage = message;
      status.textContent = message;
      button.textContent = 'Working…';
    });
    try { localStorage.setItem('viffr.desktop.local-port', port.value); } catch { /* Connection can proceed without remembering the port. */ }
    status.textContent = `Service ready. Opening ${url}…`;
    hint.hidden = true;
    window.location.replace(url);
  } catch (error) {
    heading.textContent = 'Couldn’t open Viffr';
    status.textContent = `${stage} ${error instanceof Error ? error.message : String(error)}`;
    status.classList.add('error');
    hint.hidden = true;
  } finally {
    clearTimeout(slow);
    button.textContent = 'Retry'; button.disabled = false; port.disabled = false;
  }
}
form.addEventListener('submit', event => { event.preventDefault(); void connectLocal(); });
// The old target preference may have selected a remote tunnel; do not reuse it.
void connectLocal();
