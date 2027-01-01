const name = document.getElementById('name');
name.textContent = window.VIFFR_BRANDING.productName;
document.title = window.VIFFR_BRANDING.productName;
document.getElementById('tagline').textContent = window.VIFFR_BRANDING.tagline;
const form = document.getElementById('connection');
const port = document.getElementById('port');
const button = document.getElementById('connect');
const status = document.getElementById('status');
try { port.value = localStorage.getItem('viffr.desktop.local-port') || '5173'; } catch { /* Storage is optional for connection preferences. */ }
async function connectLocal() {
  if (!form.reportValidity() || button.disabled) return;
  button.disabled = true; port.disabled = true;
  status.textContent = 'Connecting to Viffr… First-time setup can take a minute.'; status.classList.remove('error');
  try {
    const url = await window.viffrDesktop.connect(Number(port.value));
    try { localStorage.setItem('viffr.desktop.local-port', port.value); } catch { /* Connection can proceed without remembering the port. */ }
    window.location.replace(url);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error); status.classList.add('error'); button.textContent = 'Retry';
  } finally { button.disabled = false; port.disabled = false; }
}
form.addEventListener('submit', event => { event.preventDefault(); void connectLocal(); });
// The old target preference may have selected a remote tunnel; do not reuse it.
void connectLocal();
