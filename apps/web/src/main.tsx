import { enterAccount, restoreDevice } from './account.ts';
import { DeviceSetup } from './Login.tsx';
import React from "react";
import { createRoot } from "react-dom/client";
import { branding } from "../../../packages/branding/index.ts";
import "./style.css";
import { startPulse } from "./ui/pulse.ts";

document.title = branding.productName;
const favicon = document.createElement("link");
favicon.rel = "icon"; favicon.type = "image/png"; favicon.href = branding.iconUrl;
document.head.append(favicon);
const root = createRoot(document.getElementById('root')!);
async function start() {
  if (document.querySelector('meta[name=viffr-accounts]')) {
    const device = await restoreDevice();
    if (!device.tag) { root.render(<DeviceSetup {...device}/>); return; }
    enterAccount(device);
  }
  if (new URLSearchParams(location.search).has('file')) {
    void import('./files/FilePage.tsx').then(({ FilePage }) => root.render(<FilePage/>));
  } else {
    startPulse();
    void import('./App.tsx').then(({ App }) => root.render(<React.StrictMode><App/></React.StrictMode>));
  }
}
void start().catch(error => root.render(<main className="account-login"><div>
  <p role="alert">{error instanceof Error ? error.message : 'Could not connect to Viffr.'}</p>
  <button onClick={() => location.reload()}>Try again</button>
</div></main>));
