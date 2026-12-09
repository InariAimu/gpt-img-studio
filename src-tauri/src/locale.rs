#[cfg(windows)]
pub fn preferred_languages() -> Vec<String> {
    use windows::core::PWSTR;
    use windows::Win32::Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME};

    let (mut count, mut length) = (0, 0);
    // Windows returns a double-NUL-terminated list in the user's preferred order.
    if unsafe { GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, None, &mut length) }
        .is_err()
    {
        return Vec::new();
    }
    let mut buffer = vec![0u16; length as usize];
    if unsafe {
        GetUserPreferredUILanguages(
            MUI_LANGUAGE_NAME,
            &mut count,
            Some(PWSTR(buffer.as_mut_ptr())),
            &mut length,
        )
    }
    .is_err()
    {
        return Vec::new();
    }
    buffer
        .split(|&ch| ch == 0)
        .take_while(|tag| !tag.is_empty())
        .map(String::from_utf16_lossy)
        .collect()
}

#[cfg(target_os = "macos")]
pub fn preferred_languages() -> Vec<String> {
    let languages = objc2_foundation::NSLocale::preferredLanguages();
    (0..languages.count())
        .map(|index| languages.objectAtIndex(index).to_string())
        .collect()
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn preferred_languages() -> Vec<String> {
    Vec::new()
}
