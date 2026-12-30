// Shows meeting times in the reader's own time zone, and tells the server which zone a new time was typed in.
for (const el of document.querySelectorAll('time[datetime]')) {
  el.textContent = new Date(el.dateTime).toLocaleString([], { dateStyle: 'full', timeStyle: 'short' });
}
const form = document.getElementById('book');
form?.addEventListener('submit', () => {
  form.elements.offset.value = new Date(form.elements.time.value).getTimezoneOffset();
});
const label = document.getElementById('zone');
if (label) label.textContent = 'your local time';
