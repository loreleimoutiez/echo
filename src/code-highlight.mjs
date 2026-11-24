import { common, createLowlight } from 'lowlight';
import { indexedColor } from './theme.mjs';

const lowlight = createLowlight(common);
const scopes = {
  keyword: 'keyword', meta: 'keyword', selector: 'keyword', 'selector-tag': 'keyword',
  string: 'string', regexp: 'string', quote: 'string', addition: 'string',
  number: 'literal', literal: 'literal', deletion: 'literal',
  title: 'symbol', type: 'symbol', function: 'symbol', attr: 'symbol', 'built_in': 'symbol',
  comment: 'comment', doctag: 'comment',
};

function renderNodes(children, colors, inherited) {
  return children.map(node => {
    if (node.type === 'text') {
      return inherited === undefined ? node.value
        : node.value.split('\n').map(line => line ? `\x1b[38;5;${inherited}m${line}\x1b[39m` : '').join('\n');
    }
    const scope = node.properties?.className?.find(name => name.startsWith('hljs-'))?.slice(5);
    return renderNodes(node.children, colors, colors[scopes[scope]] ?? inherited);
  }).join('');
}

export function highlightCodeBlocks(text, { syntax, codeCanvas, codeText }) {
  if (!syntax || (!text.includes('```') && !text.includes('~~~'))) return text;
  const colors = Object.fromEntries(Object.entries(syntax).map(([scope, color]) => [scope, indexedColor(color)]));
  const lines = text.split('\n');
  for (let start = 0; start < lines.length; start++) {
    const fence = /^ {0,3}(`{3,}|~{3,})\s*([\w.+#-]*)/.exec(lines[start]);
    if (!fence) continue;
    const [, marker, language] = fence;
    let end = start + 1;
    const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*$`);
    while (end < lines.length && !closing.test(lines[end])) end++;
    if (end === lines.length) break;
    const code = lines.slice(start + 1, end).join('\n');
    if (language && code.length <= 16000 && lowlight.registered(language.toLowerCase())) {
      try {
        const highlighted = lowlight.highlight(language.toLowerCase(), code);
        const backdrop = `\x1b[48;5;${indexedColor(codeCanvas)}m\x1b[38;5;${indexedColor(codeText)}m`;
        const codeLines = renderNodes(highlighted.children, colors, indexedColor(codeText)).split('\n')
          .map(line => line ? backdrop + line + '\x1b[0m' : line);
        lines.splice(start + 1, end - start - 1, ...codeLines);
      } catch {
        // An unsupported grammar must not prevent the conversation from rendering.
      }
    }
    start = end;
  }
  return lines.join('\n');
}
