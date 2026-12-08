try {
    const preference = localStorage.getItem('bookaria.theme');
    const scheme = preference === 'dark' || preference === 'light' ? preference : 'light dark';
    const dark =
        preference === 'dark' ||
        (preference !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', scheme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', dark ? '#111113' : '#ffffff');
    document.documentElement.classList.toggle('dark', dark);
} catch {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute('content', dark ? '#111113' : '#ffffff');
    document.documentElement.classList.toggle('dark', dark);
}
