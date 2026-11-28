"""Общая навигация для страниц команды и личных кабинетов."""
from html import escape


def workspace_nav(home, brand, label, current, links):
    """Собирает боковую панель и раскрываемое меню на телефоне."""
    items = []
    for name, icon, href, active in links:
        flag = ' is-now' if active else ''
        aria = ' aria-current="page"' if active else ''
        items.append(
            f'<a class="nav-chip{flag}" href="{escape(href, quote=True)}"{aria}>'
            f'<i class="ph-bold {escape(icon)}" aria-hidden="true"></i> {escape(name)}</a>'
        )
    rows = "".join(items)
    return f"""  <a class="op-skip" href="#workspace-content">К содержанию</a>
  <header class="nav op-nav">
    <div class="wrap nav-inner">
      <a class="nav-logo" href="{escape(home, quote=True)}"><span class="dot"><i class="ph-bold ph-pulse" aria-hidden="true"></i></span> {escape(brand)}</a>
      <nav class="nav-links dash-links op-nav-desktop" aria-label="{escape(label)}">{rows}</nav>
      <details class="op-nav-mobile">
        <summary>{escape(current)} <span class="op-nav-chevron" aria-hidden="true">⌄</span></summary>
        <nav class="nav-links dash-links" aria-label="{escape(label)}">{rows}</nav>
      </details>
    </div>
  </header>"""
