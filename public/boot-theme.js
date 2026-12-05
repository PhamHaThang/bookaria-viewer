try {
    const preference = localStorage.getItem('bookaria.theme');
    const scheme = preference === 'dark' || preference === 'light' ? preference : 'light dark';
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', scheme);
    document.documentElement.classList.toggle(
        'dark',
        preference === 'dark' ||
            (preference !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches),
    );
} catch {
    document.documentElement.classList.toggle(
        'dark',
        matchMedia('(prefers-color-scheme: dark)').matches,
    );
}
