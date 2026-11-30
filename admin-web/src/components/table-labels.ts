/**
 * On phones, tables show each row as a card (see "Tables as cards" in styles.css). Each cell then
 * needs its column name, so this copies the header text of every table in a .table-wrap onto its
 * cells as data-label. It watches the page, so tables that load or change later are labelled too.
 * Nothing changes on wider screens: the table looks exactly as before.
 */
export function startTableLabels() {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;
  let queued = false;
  const label = () => {
    queued = false;
    document.querySelectorAll<HTMLTableElement>('.table-wrap > table').forEach((table) => {
      const heads = Array.from(table.querySelectorAll<HTMLTableCellElement>('thead tr:last-child th')).map(
        (th) => (th.textContent ?? '').trim() || th.getAttribute('aria-label') || '',
      );
      if (!heads.length) return;
      table.classList.add('has-labels');
      table.querySelectorAll<HTMLTableRowElement>('tbody tr').forEach((tr) => {
        let col = 0;
        Array.from(tr.cells).forEach((cell) => {
          // Action-only columns ("Actions") have no visible header: no label on the card.
          const text = heads[col] === 'Actions' ? '' : heads[col] ?? '';
          if (cell.getAttribute('data-label') !== text) cell.setAttribute('data-label', text);
          col += cell.colSpan || 1;
        });
      });
    });
  };
  const queue = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(label);
  };
  new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, characterData: true });
  queue();
}
