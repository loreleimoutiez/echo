for (const button of document.querySelectorAll('.copy')) {
  const label = button.textContent;
  const french = document.documentElement.lang === 'fr';
  let reset;
  button.addEventListener('click', async () => {
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(button.parentElement.querySelector('code').textContent.trim());
      button.textContent = french ? 'Copié' : 'Copied';
    } catch {
      button.textContent = french ? 'Sélectionner et copier' : 'Select and copy';
    }
    reset = setTimeout(() => { button.textContent = label; }, 1800);
  });
}

function openLinkedStep() {
  const step = document.getElementById(location.hash.slice(1));
  if (step instanceof HTMLDetailsElement) step.open = true;
}

openLinkedStep();
window.addEventListener('hashchange', openLinkedStep);
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (link && link.hash === location.hash) openLinkedStep();
});

function updateLanguageLinks() {
  for (const link of document.querySelectorAll('.languages a')) {
    const url = new URL(link.href);
    url.hash = location.hash;
    link.href = url.href;
  }
}

updateLanguageLinks();
window.addEventListener('hashchange', updateLanguageLinks);
