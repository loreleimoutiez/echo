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

function updateLanguageLinks() {
  for (const link of document.querySelectorAll('.languages a')) {
    const url = new URL(link.href);
    url.hash = location.hash;
    link.href = url.href;
  }
}

updateLanguageLinks();
window.addEventListener('hashchange', updateLanguageLinks);

const themeToggle = document.querySelector('.theme-toggle');
const themeColor = document.querySelector('meta[name="theme-color"]');

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeToggle.textContent = theme === 'light' ? themeToggle.dataset.dark : themeToggle.dataset.light;
  themeColor.content = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
}

let theme = 'dark';
try {
  if (localStorage.getItem('echo-site-theme') === 'light') theme = 'light';
} catch {
  // The switch still works for the current page when browser storage is blocked.
}
setTheme(theme);
themeToggle.hidden = false;
themeToggle.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  setTheme(theme);
  try {
    localStorage.setItem('echo-site-theme', theme);
  } catch {
    // Keep the current selection even if it cannot be saved.
  }
});

const menuToggle = document.querySelector('.menu-toggle');
const siteNav = document.getElementById('site-nav');
const compactMenu = window.matchMedia('(max-width: 680px)');

function setMenuOpen(open) {
  menuToggle.setAttribute('aria-expanded', String(open));
  siteNav.hidden = compactMenu.matches && !open;
}

menuToggle.hidden = false;
setMenuOpen(false);
menuToggle.addEventListener('click', () => setMenuOpen(menuToggle.getAttribute('aria-expanded') === 'false'));
compactMenu.addEventListener('change', () => setMenuOpen(false));
siteNav.addEventListener('click', event => {
  if (compactMenu.matches && event.target.closest('a')) setMenuOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
    setMenuOpen(false);
    menuToggle.focus();
  }
});

const story = document.querySelector('.story');
if (story) {
  const motionPreference = window.matchMedia('(prefers-reduced-motion: no-preference)');
  const stage = story.querySelector('.story-stage');
  const steps = [...story.querySelectorAll('.story-step')];
  const windows = [...story.querySelectorAll('.story-window')];
  const depths = [.9, 1.2, 1, 1.6, .7, 1.45, .8, 1.3, .65, 1.08, .74, 1.52, .94, 1.38, .68, 1.16, 1.75, .81, 1.31, .87];
  const scrollLink = story.querySelector('.story-scroll-link');
  let pendingFrame = 0;
  let activeStep = -1;
  const clamp = value => Math.max(0, Math.min(1, value));
  const ease = value => {
    const t = clamp(value);
    return t * t * (3 - 2 * t);
  };

  function renderStory() {
    pendingFrame = 0;
    const distance = story.offsetHeight - stage.offsetHeight;
    const progress = distance > 0 ? clamp(-story.getBoundingClientRect().top / distance) : 0;
    const sceneProgress = progress * 3;
    const gather = clamp(sceneProgress);
    const tui = clamp(sceneProgress - 1);
    const remote = clamp(sceneProgress - 2);
    story.style.setProperty('--progress', progress);
    story.style.setProperty('--gather', gather);
    story.style.setProperty('--cluster-fade', 1 - ease(tui / .26));
    story.style.setProperty('--assembly', ease(tui / .34));
    story.style.setProperty('--tui', ease(tui / .29) * (1 - ease(remote / .45)));
    story.style.setProperty('--tui-details', clamp((tui - .06) / .86));
    story.style.setProperty('--fold', ease(remote / .46));
    story.style.setProperty('--phone', ease((remote - .17) / .28));
    story.style.setProperty('--session-details', clamp((remote - .21) / .37));
    story.style.setProperty('--chat', ease((remote - .61) / .23));
    story.style.setProperty('--chat-flow', clamp((remote - .67) / .33));
    story.style.setProperty('--merge-light', ease((gather - .70) / .30) * (1 - ease(tui / .44)));
    for (const [index, panel] of windows.entries()) {
      panel.style.setProperty('--travel', Math.pow(gather, depths[index]));
    }
    const textFades = [
      1 - ease((tui - .10) / .30),
      ease((tui - .18) / .25) * (1 - ease((remote - .22) / .29)),
      ease((remote - .32) / .26),
    ];
    const textOffsets = [-32 * gather - 12 * tui, 44 - 55 * tui - 20 * remote, 45 - 56 * remote];
    for (const [index, panel] of steps.entries()) {
      panel.style.setProperty('--text-opacity', textFades[index]);
      panel.style.setProperty('--text-offset', `${textOffsets[index]}px`);
    }
    const step = textFades.indexOf(Math.max(...textFades));
    if (step === activeStep) return;
    activeStep = step;
    story.dataset.step = String(step);
    for (const [index, panel] of steps.entries()) panel.inert = index !== step;
  }

  function scheduleStory() {
    if (!pendingFrame) pendingFrame = requestAnimationFrame(renderStory);
  }

  function configureStory() {
    story.toggleAttribute('data-motion', motionPreference.matches);
    scrollLink.hash = motionPreference.matches ? 'echo-tui' : 'workspace';
    if (motionPreference.matches) {
      window.addEventListener('scroll', scheduleStory, { passive: true });
      window.addEventListener('resize', scheduleStory);
      renderStory();
    } else {
      window.removeEventListener('scroll', scheduleStory);
      window.removeEventListener('resize', scheduleStory);
      cancelAnimationFrame(pendingFrame);
      pendingFrame = 0;
      activeStep = -1;
      for (const panel of steps) panel.inert = false;
    }
  }

  motionPreference.addEventListener('change', configureStory);
  configureStory();
}
