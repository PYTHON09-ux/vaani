import { esc, layout } from './layout.js';

export function renderNewDeviceEmail({ deviceLabel, ip, when }) {
  const whenText = new Date(when).toUTCString();
  const bodyHtml = `<p style="margin:0 0 12px">Your account was just signed in on a new device.</p>
<p style="margin:0 0 4px"><b>Device:</b> ${esc(deviceLabel)}</p>
<p style="margin:0 0 4px"><b>Approximate IP:</b> ${esc(ip)}</p>
<p style="margin:0 0 16px"><b>Time:</b> ${esc(whenText)}</p>
<p style="margin:0">If this was you, no action is needed. If not, open Vaani &rarr; Settings &rarr; Devices and sign that device out.</p>`;
  return {
    subject: 'New device signed in to Vaani',
    html: layout({ title: 'New device sign-in', bodyHtml }),
    text: `New sign-in to your Vaani account.\nDevice: ${deviceLabel}\nIP: ${ip}\nTime: ${whenText}\nIf this wasn't you, sign that device out in Settings > Devices.`,
  };
}
