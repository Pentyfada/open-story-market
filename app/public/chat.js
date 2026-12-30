// Keeps the chat up to date. Without this script the chat still works by reloading the page.
const box = document.getElementById('chat');
const form = document.getElementById('send');
let running = false, again = false;

async function refresh() {
  if (running) { again = true; return; }
  running = true;
  try {
    const res = await fetch(box.dataset.src);
    if (res.ok) box.innerHTML = await res.text(); // our own page fragment, escaped by the server
  } finally {
    running = false;
    if (again) { again = false; refresh(); }
  }
}

function connect(wait = 2000) {
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${box.dataset.live}`);
  socket.onopen = () => { wait = 2000; refresh(); };
  socket.onmessage = refresh;
  socket.onclose = () => setTimeout(() => connect(Math.min(wait * 2, 60000)), wait);
}
connect();

form?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const res = await fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)) });
    if (!res.ok) { location.reload(); return; }
    form.reset();
    await refresh();
  } finally {
    button.disabled = false;
  }
});
