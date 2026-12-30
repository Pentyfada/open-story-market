// Joins the video room. Camera and microphone stay off until you choose.
const box = document.getElementById('call');
const status = document.getElementById('status');

async function start() {
  RtkUiKit.defineCustomElements();
  const meeting = await RealtimeKitClient.init({ authToken: box.dataset.token, defaults: { audio: false, video: false } });
  const screen = document.createElement('rtk-meeting');
  screen.setAttribute('show-setup-screen', 'true');
  box.replaceChildren(screen);
  screen.meeting = meeting;
  status.textContent = '';
}
start().catch((e) => {
  console.error(e);
  status.textContent = 'The video room could not be opened. Go back and try again.';
});
