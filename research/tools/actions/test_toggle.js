(async () => {
  const id = 'nameed83c8b4-7c70-4033-9490-1ac528f00696';
  const l = document.querySelector(`label[for="${id}"]`);
  const before = [...document.querySelectorAll('main fieldset input[type=checkbox]')].map(e => ({ label: e.nextElementSibling?.innerText, checked: e.checked }));
  l.click();
  await new Promise(r => setTimeout(r, 500));
  const after = [...document.querySelectorAll('main fieldset input[type=checkbox]')].map(e => ({ label: e.nextElementSibling?.innerText, checked: e.checked }));
  return JSON.stringify({ before, after });
})()
