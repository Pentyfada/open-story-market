// Uses the phone's share sheet; on other devices, copies the link.
for (const button of document.querySelectorAll('button.share')) {
  button.addEventListener('click', async () => {
    const url = new URL(button.dataset.url, location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: button.dataset.title, url });
      else { await navigator.clipboard.writeText(url); button.textContent = 'Link copied'; }
    } catch (e) {
      if (e.name !== 'AbortError') button.textContent = url;
    }
  });
}
