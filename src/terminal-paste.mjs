const start = Buffer.from('\x1b[200~');
const end = Buffer.from('\x1b[201~');

// Blessed forwards raw data and also decodes it as keys. Filter both paths
// before handing ordinary input back to its listeners.
export function terminalPaste(input, listeners, insert) {
  for (const listener of listeners) input.off('data', listener);

  let tail = Buffer.alloc(0);
  let chunks;
  let size = 0;
  let timer;
  const emit = data => {
    if (!data.length) return;
    for (const listener of listeners) listener.call(input, data);
  };
  const forward = data => {
    // Blessed recognizes only the first SGR mouse event in a read.
    let offset = 0;
    for (const match of data.toString('latin1').matchAll(/\x1b\[<\d+;\d+;\d+[mM]/g)) {
      emit(data.subarray(offset, match.index));
      offset = match.index + match[0].length;
      emit(data.subarray(match.index, offset));
    }
    emit(data.subarray(offset));
  };
  function receive(data) {
    clearTimeout(timer);
    let buffer = Buffer.concat([tail, data]);
    tail = Buffer.alloc(0);
    while (buffer.length) {
      const marker = chunks ? end : start;
      const index = buffer.indexOf(marker);
      let length = index < 0 ? buffer.length : index;
      if (index < 0) {
        for (let n = Math.min(buffer.length, marker.length - 1); n > 0; n--) {
          if (buffer.subarray(-n).equals(marker.subarray(0, n))) {
            length -= n;
            tail = buffer.subarray(-n);
            break;
          }
        }
      }
      const content = buffer.subarray(0, length);
      if (chunks) {
        // Retain enough UTF-8 bytes for the largest supported input field.
        const piece = content.subarray(0, Math.max(0, 128256 - size));
        if (piece.length) chunks.push(piece);
        size += piece.length;
      } else {
        forward(content);
      }
      if (index < 0) {
        if (!chunks && tail.length) timer = setTimeout(() => {
          const pending = tail;
          tail = Buffer.alloc(0);
          forward(pending);
        }, 25);
        return;
      }
      if (chunks) {
        const value = Buffer.concat(chunks).toString('utf8');
        chunks = undefined;
        size = 0;
        insert(value);
      } else {
        chunks = [];
      }
      buffer = buffer.subarray(index + marker.length);
    }
  }
  input.on('data', receive);
  return {
    reset() {
      clearTimeout(timer);
      tail = Buffer.alloc(0);
      chunks = undefined;
      size = 0;
    },
    close() {
      this.reset();
      input.off('data', receive);
      for (const listener of listeners) input.on('data', listener);
    },
  };
}
