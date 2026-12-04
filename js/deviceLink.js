// Approve from another device (SYNC.md › Approve from another device). N, the new device: types the username, shows
// "Open Daily Tracker on a device where you're signed in", then a 6-digit code. O, a signed-in device: sees the
// request in its sync cycle, the person TYPES the code shown on N (3 wrong tries deny it), and O hands over the data key
// end to end. The server only relays public keys and ciphertext. All text goes through h().
import { h, openSheet, toast, isSheetOpen } from './ui.js';
import { icon } from './icons.js';
import * as S from './sync.js';
import { field, userInput, busy, askPassword } from './acctUi.js';
import { finishUpdateButton } from './secUpdate.js';

// ---------- N: sign in by approval ----------
/**
 * The new device's sheet. onSignedIn(r) gets the sign-in result ({ ok, pulled, error } or { update }) once approved.
 */
export function openApproveSignIn({ username = '', onSignedIn = () => {} } = {}) {
  const user = userInput(username);
  if (!username) user.setAttribute('autofocus', '');
  const err = h('p.form-error', { role: 'alert' });
  const body = h('div.link-n');
  const btn = h('button.btn.primary', { type: 'button', id: 'link-start' }, 'Continue');
  let timer = null, closed = false, done = false;
  const stop = () => { clearTimeout(timer); timer = null; };
  const showWaiting = (code = null) => {
    body.replaceChildren(
      h('p.set-desc', code ? 'On your other device, type this code:' : 'Open Daily Tracker on a device where you’re signed in. It asks to approve this one.'),
      code ? h('p.link-code.mono', { id: 'link-code', 'aria-label': 'Code' }, code.slice(0, 3) + ' ' + code.slice(3)) : h('p.link-wait', { role: 'status' }, icon('refresh', { size: 16 }), 'Waiting for your other device…'),
      h('p.field-hint', 'The request expires in 10 minutes.'));
  };
  const poll = async () => {
    if (closed) return;
    let r;
    try { r = await S.linkPoll(); } catch (e) {
      if (e?.status === 0) { timer = setTimeout(poll, 4000); return; }
      err.textContent = e?.message || 'Something went wrong'; stop(); return;
    }
    if (closed) return;
    if (r.state === 'code') { showWaiting(r.code); timer = setTimeout(poll, 2000); return; }
    if (r.state === 'waiting') { timer = setTimeout(poll, 2000); return; }
    if (r.state === 'denied' || r.state === 'expired') {
      body.replaceChildren(h('p.set-desc', r.state === 'denied' ? 'The other device said no. Nothing was changed.' : 'The request expired. Start again to try once more.'));
      btn.hidden = false; btn.textContent = 'Start again'; return;
    }
    if (r.state === 'approved') { done = true; sheet.close(); onSignedIn(r); }
  };
  btn.onclick = async () => {
    if (!user.value.trim()) { err.textContent = 'Enter your username.'; return; }
    const ok = await busy(btn, 'Starting…', err, () => S.linkStart(user.value));
    if (!ok) return;
    btn.hidden = true;
    showWaiting();
    timer = setTimeout(poll, 1500);
  };
  body.append(h('p.set-desc', 'Sign in by approving this device from another device where you’re already signed in. Works if you forgot your password, too.'), field('Username', user));
  const sheet = openSheet({
    title: 'Approve from another device', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); if (!btn.hidden) btn.click(); }, novalidate: true }, body, err, h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), btn],
    onClose: () => { closed = true; stop(); if (!done) S.linkCancel(); },
  });
}

// ---------- O: approve a new device ----------
const seen = new Set(); // requests already shown on this device (each is asked once; Settings lists them again)
let openFor = null;
let lastCheck = 0;
/** Check for requests (every sync cycle while visible, and at app start). */
export async function checkApprovals({ force = false } = {}) {
  if (document.visibilityState !== 'visible' || openFor || (!force && Date.now() - lastCheck < 20000)) return;
  lastCheck = Date.now();
  const links = await S.linkPending();
  const next = links.find((l) => l.state === 'pending' && !seen.has(l.id));
  if (!next || isSheetOpen() || document.querySelector('.onboarding')) return;
  seen.add(next.id);
  openApproval(next);
}
let started = false;
export function initApprovals() {
  if (started) return;
  started = true;
  S.onSyncCycle(() => { checkApprovals().catch(() => {}); });
  setTimeout(() => checkApprovals({ force: true }).catch(() => {}), 4000);
}

const timeOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** O's sheet for one request: Continue (after this device's passkey, where there is one) → type the code → approve. */
export function openApproval(link, onDone = () => {}) {
  openFor = link.id;
  const err = h('p.form-error', { role: 'alert' });
  const body = h('div.link-o');
  const go = h('button.btn.primary', { type: 'button', id: 'link-continue' }, 'Continue');
  let closed = false, timer = null, code = null, tries = 0, finished = false;
  const codeIn = h('input.input.mono.link-code-in', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, 'aria-label': 'Code from the new device' });
  const deny = async () => { finished = true; await S.linkDeny(link.id).catch(() => {}); sheet.close(); toast('Request refused', { force: true }); };
  const waitReveal = async () => {
    if (closed) return;
    let l = null;
    try { l = (await S.linkPending()).find((x) => x.id === link.id); } catch { /* retry */ }
    if (closed) return;
    if (!l) { body.replaceChildren(h('p.set-desc', 'This request has expired.')); go.hidden = true; return; }
    if (l.state === 'revealed') {
      try { code = await S.linkCodeFor(l); } catch (e) { finished = true; body.replaceChildren(h('p.form-error', e.message)); go.hidden = true; return; }
      if (code) {
        body.replaceChildren(h('p.set-desc', `Type the 6-digit code shown on ${link.deviceName}.`), field('Code', codeIn));
        go.hidden = false; go.textContent = 'Approve'; go.onclick = approve;
        setTimeout(() => codeIn.focus(), 50);
        return;
      }
    }
    timer = setTimeout(waitReveal, 2000);
  };
  const approve = async () => {
    const typed = codeIn.value.replace(/\D/g, '');
    if (typed.length !== 6) { err.textContent = 'Type the 6 digits.'; return; }
    if (typed !== code) {
      tries++;
      if (tries >= 3) { await deny(); toast('Wrong code 3 times: the request was refused.', { force: true, duration: 6000 }); return; }
      err.textContent = `That code doesn’t match. ${3 - tries} ${3 - tries === 1 ? 'try' : 'tries'} left.`;
      codeIn.select(); return;
    }
    const ok = await busy(go, 'Approving…', err, async () => { await S.linkApprove(link.id); return true; });
    if (!ok) return;
    finished = true;
    sheet.close();
    toast(`${link.deviceName} is signed in`, { force: true, duration: 5000 });
  };
  go.onclick = async () => {
    let needsUpdate = false;
    const ok = await busy(go, 'Waiting…', err, async () => {
      if (!(await S.confirmWithDevicePasskey())) throw new Error('Confirm with your passkey to approve.');
      try { await S.linkOffer(link); } catch (e) { needsUpdate = e?.code === 'SECURITY_UPDATE_FIRST'; throw e; }
      return true;
    });
    if (needsUpdate) {
      // An unswitched account can't approve (QA change 5): the Security update comes first, then the request again.
      go.hidden = true;
      body.replaceChildren(h('p.set-desc', `To approve ${link.deviceName}, finish the security update on this device first. Then ask on ${link.deviceName} again.`),
        h('div.set-actions', finishUpdateButton(() => sheet.close())));
      err.textContent = '';
      return;
    }
    if (!ok) return;
    go.hidden = true;
    body.replaceChildren(h('p.link-wait', { role: 'status' }, icon('refresh', { size: 16 }), `Waiting for ${link.deviceName} to show its code…`));
    timer = setTimeout(waitReveal, 1500);
  };
  body.append(h('p.set-desc', `Sign in on ${link.deviceName}? Started ${timeOf(link.createdAt)}.`), h('p.field-hint', 'Only approve a device you have in front of you. You’ll type the code it shows.'));
  const sheet = openSheet({
    title: 'Approve a new device?', cls: 'acct',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); if (!go.hidden) go.click(); }, novalidate: true }, body, err, h('button', { type: 'submit', hidden: true })),
    footer: [h('button.btn.ghost', { type: 'button', id: 'link-deny', onclick: deny }, 'Deny'), go],
    onClose: () => { closed = true; clearTimeout(timer); openFor = null; if (!finished && code) S.linkDeny(link.id).catch(() => {}); onDone(); },
  });
}

/** Settings › Sign-in methods: "This device can approve new devices" and the requests waiting. */
export function approveBlock(rerender) {
  const box = h('div.acct-approve');
  const sw = h('input', { type: 'checkbox', id: 'acct-approve-switch', role: 'switch', checked: S.approveOn() });
  const err = h('p.form-error', { role: 'alert' });
  const list = h('ul.acct-list', { role: 'list' });
  const note = h('span.set-desc');
  const fill = async () => {
    const can = await S.canApprove();
    note.textContent = !S.approveOn() ? 'Off on this device.' : can ? 'A new device can sign in when you approve it here and type the code it shows.' : 'Unlock this device once to approve new devices (sign in again, or add a passkey).';
    const links = can ? await S.linkPending() : [];
    list.replaceChildren(...links.filter((l) => l.state === 'pending').map((l) => h('li', h('div.set-text', h('span', l.deviceName), h('span.set-desc', `Waiting since ${timeOf(l.createdAt)}`)),
      h('button.btn.secondary.small', { type: 'button', onclick: () => openApproval(l, rerender) }, 'Review'))));
  };
  sw.addEventListener('change', async () => {
    err.textContent = '';
    try { await S.setApprove(sw.checked); } catch (e) {
      // Turning it on needs the data key once: the password unlocks it here.
      const pw = sw.checked && !(await S.hasLocalKey()) ? await askPassword('Enter your password to let this device approve new devices.') : null;
      try { if (!pw) throw e; await S.setApprove(true, { password: pw }); } catch (e2) { sw.checked = !sw.checked; err.textContent = e2?.message || 'Couldn’t change it'; }
    }
    fill();
  });
  box.append(h('label.check-row.acct-approve-row', { for: 'acct-approve-switch' }, sw, h('span', 'This device can approve new devices')), note, list, err);
  fill().catch(() => {});
  return box;
}
