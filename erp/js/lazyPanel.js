import { el } from './utils.js';
import { disposeTableObservers } from './ui.js';

// Each visit gets its own host: late imports cannot replace a newer tab.
// Cache browser modules only; render from the current store on every visit.
export function renderLazyPanel(container, load) {
  disposeTableObservers(container);
  const host = el('div', {}, [el('p', {role:'status'}, 'Loading…')]);
  container.replaceChildren(host);
  load().then(render => {
    if (host.isConnected) { host.replaceChildren(); render(host); }
  }).catch(() => {
    if (host.isConnected) host.replaceChildren(el('p', {}, 'Could not load this section.'), el('button', {
      type:'button', class:'btn btn-ghost', onClick:()=>renderLazyPanel(container, load),
    }, 'Retry'));
  });
}
