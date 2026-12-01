const wrappers = {
  bold: ['<strong>', '</strong>'],
  italic: ['<em>', '</em>'],
  highlight: ['<mark>', '</mark>'],
};

async function pictureData(file, budget) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Choose a PNG, JPEG or WebP picture.');
  if (file.size > 12 * 1024 * 1024)
    throw new Error('Choose a picture smaller than 12 MB.');
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    for (let attempt = 0; attempt < 9; attempt++) {
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas
        .getContext('2d')
        .drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/webp', 0.78);
      if (data.startsWith('data:image/webp;base64,') && data.length <= budget)
        return data;
      scale *= 0.75;
    }
    throw new Error('This document is too full for the picture.');
  } finally {
    image.close();
  }
}

export function setupFormatting({ input, currentReplica, changed, notice }) {
  const toolbar = document.getElementById('format-tools');
  const picker = document.getElementById('picture-file');
  function commit(replica, delta, edit) {
    if (replica.text.length + delta > 100000)
      throw new Error('The document limit is 100,000 characters.');
    replica.undo.stopCapturing();
    const direction = input.selectionDirection;
    let caret;
    replica.doc.transact(() => {
      caret = edit(replica.text);
    }, 'local');
    replica.undo.stopCapturing();
    input.value = replica.text.toString();
    input.focus();
    input.setSelectionRange(...caret, direction);
    changed();
  }
  function wrap(before, after) {
    const r = currentReplica();
    if (!r) return;
    const start = input.selectionStart,
      end = input.selectionEnd;
    const source = r.text.toString();
    const unwrap =
      start >= before.length &&
      source.slice(start - before.length, start) === before &&
      source.slice(end, end + after.length) === after;
    const empty = start === end;
    const placeholder = empty ? 'text' : '';
    commit(
      r,
      unwrap
        ? -before.length - after.length
        : before.length + after.length + placeholder.length,
      (text) => {
        if (unwrap) {
          text.delete(end, after.length);
          text.delete(start - before.length, before.length);
          return [start - before.length, end - before.length];
        }
        text.insert(end, placeholder + after);
        text.insert(start, before);
        return [
          start + before.length,
          end + before.length + placeholder.length,
        ];
      },
    );
  }
  function insert(value, suffix = '', target) {
    const r = currentReplica();
    if (!r || (target && target.replica !== r)) return;
    const range = target
      ? r.resolve(target.range)
      : { start: input.selectionStart, end: input.selectionEnd };
    if (!range) return;
    const { start, end } = range;
    commit(r, value.length + suffix.length - (end - start), (text) => {
      if (end > start) text.delete(start, end - start);
      text.insert(start, value);
      if (suffix) text.insert(text.length, suffix);
      return [start + value.length, start + value.length];
    });
  }
  async function addPicture(file, target) {
    if (!file || !target) return;
    try {
      const data = await pictureData(
        file,
        Math.min(32000, 100000 - target.replica.text.length - 200),
      );
      const label = 'picture-' + crypto.randomUUID();
      const alt =
        file.name
          .replace(/\.[^.]+$/, '')
          .replace(/[^\p{L}\p{N} _-]/gu, '')
          .slice(0, 60) || 'Picture';
      insert(
        '![' + alt + '][' + label + ']',
        '\n\n[' + label + ']: ' + data + '\n',
        target,
      );
    } catch (error) {
      notice(error);
    }
  }
  function target() {
    const r = currentReplica();
    return (
      r && {
        replica: r,
        range: r.selection(input.selectionStart, input.selectionEnd),
      }
    );
  }
  let pickedAt;
  document.getElementById('insert-picture').onclick = () => {
    pickedAt = target();
    if (pickedAt) picker.click();
  };
  picker.onchange = () => {
    const file = picker.files[0];
    picker.value = '';
    void addPicture(file, pickedAt);
  };
  function paste(event) {
    const file = Array.from(event.clipboardData?.files ?? []).find((f) =>
      f.type.startsWith('image/'),
    );
    if (file && currentReplica()) {
      event.preventDefault();
      void addPicture(file, target());
      return true;
    }
    return false;
  }
  input.addEventListener('paste', paste);
  toolbar.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) e.preventDefault();
  });
  toolbar.addEventListener('click', (event) => {
    const button = event.target.closest('[data-wrap]');
    if (button)
      try {
        wrap(...wrappers[button.dataset.wrap]);
      } catch (error) {
        notice(error);
      }
  });
  toolbar.addEventListener('change', (event) => {
    const control = event.target;
    if (!control.dataset.format || !control.value) return;
    const value = control.value;
    control.selectedIndex = 0;
    try {
      if (control.dataset.format === 'shape') insert(value);
      else
        wrap(
          '<span class="ms-' + control.dataset.format + '-' + value + '">',
          '</span>',
        );
    } catch (error) {
      notice(error);
    }
  });
  input.addEventListener('keydown', (event) => {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      event.shiftKey ||
      !currentReplica()
    )
      return;
    const name = { b: 'bold', i: 'italic' }[event.key.toLowerCase()];
    if (name) {
      event.preventDefault();
      try {
        wrap(...wrappers[name]);
      } catch (error) {
        notice(error);
      }
    }
  });
  return {
    paste,
    toggle(name) {
      try {
        wrap(...wrappers[name]);
      } catch (error) {
        notice(error);
      }
    },
  };
}
