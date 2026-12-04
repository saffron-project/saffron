export interface MenuItem {
  label: string;
  key?: string;
  run?(): void;
  children?: MenuItem[];
}
type Point = { x: number; y: number };
export function inTriangle(p: Point, a: Point, b: Point, c: Point) {
  const sign = (x: Point, y: Point, z: Point) =>
    (x.x - z.x) * (y.y - z.y) - (y.x - z.x) * (x.y - z.y);
  const d = [sign(p, a, b), sign(p, b, c), sign(p, c, a)];
  return !(d.some((x) => x < 0) && d.some((x) => x > 0));
}
let closeCurrent = () => {};
export function openMenu(items: MenuItem[], x: number, y: number) {
  closeCurrent();
  const controller = new AbortController();
  interface Level {
    element: HTMLDivElement;
    items: MenuItem[];
    parent?: HTMLButtonElement;
    hot?: HTMLButtonElement;
    apex?: Point;
    timer?: ReturnType<typeof setTimeout>;
    stall?: ReturnType<typeof setTimeout>;
  }
  const levels: Level[] = [];
  let pointer: Point = { x, y };
  const previous = document.activeElement as HTMLElement | null;
  function dismiss(element: HTMLDivElement) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      element.remove();
      return;
    }
    if (element.classList.contains('closing')) return;
    element.classList.add('closing');
    element.setAttribute('aria-hidden', 'true');
    element.inert = true;
    setTimeout(() => element.remove(), 150);
  }
  function trim(from: number) {
    for (const level of levels.splice(from)) {
      clearTimeout(level.timer);
      clearTimeout(level.stall);
      dismiss(level.element);
    }
  }
  function close() {
    trim(0);
    controller.abort();
    previous?.focus();
  }
  closeCurrent = close;
  function push(
    items: MenuItem[],
    left: number,
    top: number,
    parent?: HTMLButtonElement,
  ) {
    const element = document.createElement('div');
    element.className = 'menu';
    element.role = 'menu';
    const level: Level = { element, items, parent };
    levels.push(level);
    items.forEach((item, index) => {
      const button = document.createElement('button');
      button.className = 'it';
      button.role = 'menuitem';
      button.setAttribute('aria-label', item.label);
      button.dataset.index = String(index);
      button.textContent = item.label;
      if (item.children) {
        button.setAttribute('aria-haspopup', 'menu');
        const chevron = document.createElement('span');
        chevron.textContent = '›';
        chevron.style.marginLeft = 'auto';
        button.append(chevron);
      }
      if (item.key) {
        const key = document.createElement('kbd');
        key.className = 'key';
        key.textContent = item.key;
        button.append(key);
      }
      button.onclick = () => {
        if (item.children) sub(level, button);
        else {
          close();
          item.run?.();
        }
      };
      element.append(button);
    });
    document.body.append(element);
    if (parent) {
      const rect = parent.getBoundingClientRect();
      left = rect.right + 6;
      if (left + element.offsetWidth > innerWidth - 12)
        left = rect.left - element.offsetWidth - 6;
      top = rect.top - 5;
    }
    element.style.left =
      Math.max(12, Math.min(left, innerWidth - element.offsetWidth - 12)) +
      'px';
    element.style.top =
      Math.max(12, Math.min(top, innerHeight - element.offsetHeight - 12)) +
      'px';
    return level;
  }
  function hot(level: Level, button?: HTMLButtonElement) {
    level.hot?.classList.remove('hot');
    level.hot = button;
    button?.classList.add('hot');
  }
  function sub(level: Level, button: HTMLButtonElement) {
    const index = levels.indexOf(level),
      item = level.items[Number(button.dataset.index)];
    if (levels[index + 1]?.parent === button) return;
    trim(index + 1);
    if (item.children) {
      hot(level, button);
      level.apex = { ...pointer };
      push(item.children, 0, 0, button);
    }
  }
  function schedule(level: Level, button?: HTMLButtonElement) {
    clearTimeout(level.timer);
    const child = levels[levels.indexOf(level) + 1],
      item = button && level.items[Number(button.dataset.index)];
    if (!child && !item?.children) return;
    level.timer = setTimeout(
      () => {
        if (level.hot !== button) return;
        trim(levels.indexOf(level) + 1);
        if (button && item?.children) sub(level, button);
      },
      child ? 300 : 150,
    );
  }
  document.addEventListener(
    'pointermove',
    (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      const hit = document.elementFromPoint(pointer.x, pointer.y);
      const index = levels.findIndex((level) => level.element.contains(hit));
      if (index < 0) return;
      const level = levels[index],
        button =
          (hit as HTMLElement)?.closest<HTMLButtonElement>('.it') || undefined;
      for (const ancestor of levels.slice(0, index)) {
        clearTimeout(ancestor.timer);
        clearTimeout(ancestor.stall);
      }
      const child = levels[index + 1];
      if (child) {
        if (button === child.parent) {
          clearTimeout(level.timer);
          clearTimeout(level.stall);
          level.apex = { ...pointer };
          hot(level, button);
          return;
        }
        const rect = child.element.getBoundingClientRect(),
          side =
            rect.left >= level.element.getBoundingClientRect().right - 1
              ? rect.left
              : rect.right;
        if (
          level.apex &&
          inTriangle(
            pointer,
            level.apex,
            { x: side, y: rect.top },
            { x: side, y: rect.bottom },
          )
        ) {
          clearTimeout(level.stall);
          level.apex = { ...pointer };
          level.stall = setTimeout(() => {
            level.apex = undefined;
            hot(level, button);
            schedule(level, button);
          }, 300);
          return;
        }
        level.apex = undefined;
      }
      clearTimeout(level.stall);
      if (button !== level.hot) {
        hot(level, button);
        schedule(level, button);
      }
    },
    { signal: controller.signal },
  );
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!levels.some((level) => level.element.contains(event.target as Node)))
        close();
    },
    { signal: controller.signal, capture: true },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      const level = levels.at(-1);
      if (!level) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
      const buttons = Array.from(
          level.element.querySelectorAll<HTMLButtonElement>('.it'),
        ),
        index = buttons.indexOf(level.hot!);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next =
          buttons[
            (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) %
              buttons.length
          ];
        hot(level, next);
        next.focus();
      }
      if (event.key === 'ArrowRight' && level.hot) {
        event.preventDefault();
        sub(level, level.hot);
        levels
          .at(-1)
          ?.element.querySelector<HTMLButtonElement>('button')
          ?.focus();
      }
      if (event.key === 'ArrowLeft' && levels.length > 1) {
        event.preventDefault();
        const parent = level.parent;
        trim(levels.length - 1);
        parent?.focus();
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        level.hot?.click();
      }
    },
    { signal: controller.signal },
  );
  push(items, x, y);
  return close;
}
