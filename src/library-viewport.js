// CSS still lays out complete rows, including wrapping names, tags and actions.
// Keep a viewport of extra rows on either side so normal scrolling is continuous.
class LibraryViewport {
  constructor(list, mount) {
    this.list = list;
    this.mount = mount;
    this.projects = [];
    this.indices = new Map();
    list.addEventListener('scroll', () => {
      if (this.virtual) this.paint(list.scrollTop);
    }, { passive: true });
    this.resize = new ResizeObserver(() => this.layout());
    this.resize.observe(list);
  }

  setProjects(projects, grid) {
    // Searches and bookmark collections can produce a fresh array with the
    // same order. Keep measured heights when only button or tag state changes.
    const changed = this.projects !== projects && (this.projects.length !== projects.length ||
      projects.some((project, i) => this.projects[i].id !== project.id));
    this.projects = projects;
    if (changed) {
      this.indices.clear();
      projects.forEach((p, i) => this.indices.set(p.id, i));
    }
    this.virtual = projects.length > 100;
    this.list.classList.toggle('virtualized', this.virtual);
    this.list.classList.toggle('thumbnail-grid', grid);
    this.layout(changed, true);
  }

  layout(changed = false, refresh = false) {
    const list = this.list;
    const grid = list.classList.contains('thumbnail-grid');
    const width = list.getBoundingClientRect().width;
    const resized = width !== this.width || grid !== this.grid;
    let top = list.scrollTop;
    if (!this.virtual) {
      list.classList.remove('has-before', 'has-after');
      this.offsets = null;
      if (refresh) {
        this.mount(this.projects, 0);
        list.scrollTop = top;
      }
      this.columns = this.columnCount();
      return;
    }
    if (changed || resized || !this.offsets) {
      // Preserve the first visible asset when the CSS grid changes column count.
      const anchor = !changed && this.offsets ? this.rowAt(top) : null;
      const index = anchor === null ? 0 : anchor * this.columns;
      const offset = anchor === null ? 0 : top - this.offsets[anchor];
      this.width = width;
      this.grid = grid;
      this.columns = this.columnCount();
      this.gap = parseFloat(getComputedStyle(list).rowGap);
      this.rows = Math.ceil(this.projects.length / this.columns);
      this.offsets = new Float64Array(this.rows + 1);
      // Start with the former intrinsic card estimates including padding and border.
      const stride = (grid ? 178 : 98) + this.gap;
      for (let i = 1; i <= this.rows; i++) this.offsets[i] = i * stride;
      if (anchor !== null) top = this.offsets[Math.floor(index / this.columns)] + offset;
      refresh = true;
    }
    this.paint(top, refresh);
  }

  columnCount() {
    // Chromium returns the resolved auto-fill track widths, including empty tracks.
    return getComputedStyle(this.list).gridTemplateColumns.split(' ').length;
  }

  rowAt(top) {
    let low = 0, high = this.rows;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (this.offsets[mid] <= top) low = mid;
      else high = mid;
    }
    return low;
  }

  paint(top, refresh = false) {
    const { list, columns, rows, offsets, gap } = this;
    const height = list.clientHeight;
    const max = Math.max(0, offsets[rows] - gap - height);
    top = Math.min(Math.max(0, top), max);
    const anchor = this.rowAt(top);
    const first = Math.max(0, this.rowAt(top - height) - 1);
    const end = Math.min(rows, this.rowAt(top + height * 2) + 2);
    if (!refresh && first === this.first && end === this.end) {
      if (list.scrollTop !== top) list.scrollTop = top;
      return;
    }
    this.first = first;
    this.end = end;
    const withinRow = top - offsets[anchor];
    this.mount(this.projects.slice(first * columns, end * columns), first * columns, refresh);

    // Grid items stretch to their tallest sibling. Read one card per row, then
    // compensate for height changes above the viewport before the next paint.
    let delta = 0;
    for (let row = first; row < end; row++) {
      const card = list.children[(row - first) * columns];
      const next = offsets[row] + card.getBoundingClientRect().height + gap;
      delta = next - offsets[row + 1];
      offsets[row + 1] = next;
    }
    if (delta) for (let i = end + 1; i <= rows; i++) offsets[i] += delta;
    list.classList.toggle('has-before', first > 0);
    list.classList.toggle('has-after', end < rows);
    if (first) list.style.setProperty('--rows-before', (offsets[first] - gap) + 'px');
    if (end < rows) list.style.setProperty('--rows-after', (offsets[rows] - offsets[end] - gap) + 'px');
    list.scrollTop = max && top === max ? offsets[rows] - gap - height : offsets[anchor] + withinRow;
  }

  restore(location) {
    const top = location?.scroll || 0;
    if (!this.virtual) {
      this.list.scrollTop = top;
      return;
    }
    const index = this.indices.get(location?.anchor?.id);
    if (index === undefined) return this.paint(top);
    const row = Math.floor(index / this.columns);
    this.paint(this.offsets[row] - location.anchor.offset);
    this.list.scrollTop = this.offsets[row] - location.anchor.offset;
  }

  reveal(index) {
    const row = Math.floor(index / this.columns);
    if (this.virtual && (row < this.first || row >= this.end)) {
      this.paint(this.offsets[row]);
    }
    const card = this.list.children[index - (this.virtual ? this.first * this.columns : 0)];
    card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}
