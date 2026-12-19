use std::path::PathBuf;

/// Filter specification for the native Save File Dialog.
#[derive(Debug, Clone)]
pub struct FileFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

/// Sanitize a proposed filename so Windows Save As dialogs never reject it with FNERR_INVALIDFILENAME.
pub fn sanitize_default_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if (c as u32) < 0x20 => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        "YPmind_export".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Extract default extension (lowercase, without leading dot) from a filename or filter list.
pub fn resolve_default_extension(filename: &str, filters: &[FileFilter]) -> Option<String> {
    if let Some((_, ext)) = filename.rsplit_once('.') {
        let lower = ext.trim().to_ascii_lowercase();
        if !lower.is_empty() && lower.len() <= 16 && lower.chars().all(|c| c.is_ascii_alphanumeric())
        {
            return Some(lower);
        }
    }
    filters
        .first()
        .and_then(|f| f.extensions.first())
        .map(|e| e.trim_start_matches('.').to_ascii_lowercase())
        .filter(|e| !e.is_empty())
}

/// Ensure the chosen path carries an appropriate extension if the user omitted it.
pub fn ensure_extension(mut path: PathBuf, default_ext: Option<&str>) -> PathBuf {
    if let Some(ext) = default_ext {
        if path.extension().is_none() && !ext.is_empty() {
            path.set_extension(ext);
        }
    }
    path
}

#[cfg(target_os = "windows")]
pub fn show_save_file_dialog(
    owner_hwnd: isize,
    title: &str,
    default_filename: &str,
    initial_dir: Option<&PathBuf>,
    filters: &[FileFilter],
) -> Result<Option<PathBuf>, String> {
    use core::ffi::c_void;
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    #[repr(C)]
    struct OpenFileNameW {
        l_struct_size: u32,
        hwnd_owner: isize,
        h_instance: isize,
        lpstr_filter: *const u16,
        lpstr_custom_filter: *mut u16,
        n_max_custom_filter: u32,
        n_filter_index: u32,
        lpstr_file: *mut u16,
        n_max_file: u32,
        lpstr_file_title: *mut u16,
        n_max_file_title: u32,
        lpstr_initial_dir: *const u16,
        lpstr_title: *const u16,
        flags: u32,
        n_file_offset: u16,
        n_file_extension: u16,
        lpstr_def_ext: *const u16,
        l_cust_data: isize,
        lpfn_hook: isize,
        lp_template_name: *const u16,
        pv_reserved: *mut c_void,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    extern "system" {
        fn GetSaveFileNameW(lpofn: *mut OpenFileNameW) -> i32;
        fn CommDlgExtendedError() -> u32;
    }

    const OFN_OVERWRITEPROMPT: u32 = 0x0000_0002;
    const OFN_HIDEREADONLY: u32 = 0x0000_0004;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_EXPLORER: u32 = 0x0008_0000;

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    // Build double-null-terminated Win32 filter string:
    // "Label\0*.ext1;*.ext2\0All Files (*.*)\0*.*\0\0"
    let mut filter_wide: Vec<u16> = Vec::new();
    for f in filters {
        let patterns: Vec<String> = f
            .extensions
            .iter()
            .map(|e| format!("*.{}", e.trim_start_matches('.')))
            .collect();
        if patterns.is_empty() {
            continue;
        }
        let pattern_str = patterns.join(";");
        filter_wide.extend(f.name.encode_utf16());
        filter_wide.push(0);
        filter_wide.extend(pattern_str.encode_utf16());
        filter_wide.push(0);
    }
    filter_wide.extend("모든 파일 (*.*)".encode_utf16());
    filter_wide.push(0);
    filter_wide.extend("*.*".encode_utf16());
    filter_wide.push(0);
    filter_wide.push(0);

    // Prepare file buffer pre-filled with sanitized default filename
    let safe_name = sanitize_default_filename(default_filename);
    const MAX_FILE_CHARS: usize = 4096;
    let mut file_buf: Vec<u16> = vec![0u16; MAX_FILE_CHARS];
    let name_units: Vec<u16> = safe_name.encode_utf16().collect();
    let copy_len = name_units.len().min(MAX_FILE_CHARS - 1);
    file_buf[..copy_len].copy_from_slice(&name_units[..copy_len]);

    let title_wide = to_wide_null(title);
    let def_ext = resolve_default_extension(&safe_name, filters);
    let def_ext_wide = def_ext.as_deref().map(to_wide_null);
    let initial_dir_wide = initial_dir
        .filter(|d| d.is_dir())
        .and_then(|d| d.to_str())
        .map(to_wide_null);

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: owner_hwnd,
        h_instance: 0,
        lpstr_filter: filter_wide.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_custom_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: MAX_FILE_CHARS as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: initial_dir_wide
            .as_ref()
            .map_or(std::ptr::null(), |v| v.as_ptr()),
        lpstr_title: title_wide.as_ptr(),
        flags: OFN_EXPLORER
            | OFN_OVERWRITEPROMPT
            | OFN_HIDEREADONLY
            | OFN_PATHMUSTEXIST
            | OFN_NOCHANGEDIR,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: def_ext_wide
            .as_ref()
            .map_or(std::ptr::null(), |v| v.as_ptr()),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let result = unsafe { GetSaveFileNameW(&mut ofn) };
    if result == 0 {
        let err_code = unsafe { CommDlgExtendedError() };
        if err_code == 0 {
            // User canceled dialog
            return Ok(None);
        }
        return Err(format!(
            "파일 저장 대화상자 오류 (코드: 0x{err_code:04X})"
        ));
    }

    let end = file_buf
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(file_buf.len());
    if end == 0 {
        return Ok(None);
    }

    let selected = PathBuf::from(OsString::from_wide(&file_buf[..end]));
    Ok(Some(ensure_extension(selected, def_ext.as_deref())))
}

#[cfg(not(target_os = "windows"))]
pub fn show_save_file_dialog(
    _owner_hwnd: isize,
    _title: &str,
    default_filename: &str,
    initial_dir: Option<&PathBuf>,
    filters: &[FileFilter],
) -> Result<Option<PathBuf>, String> {
    let base = initial_dir
        .cloned()
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let safe_name = sanitize_default_filename(default_filename);
    let def_ext = resolve_default_extension(&safe_name, filters);
    Ok(Some(ensure_extension(base.join(safe_name), def_ext.as_deref())))
}

/// Reveal a saved file inside Windows Explorer (selecting it).
#[cfg(target_os = "windows")]
pub fn reveal_file_in_explorer(path: &std::path::Path) -> Result<(), String> {
    let arg = format!("/select,\"{}\"", path.to_string_lossy());
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    std::process::Command::new("explorer.exe")
        .raw_arg(&arg)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("탐색기 열기 실패: {e}"))?;
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn reveal_file_in_explorer(_path: &std::path::Path) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_windows_illegal_filename_characters() {
        assert_eq!(sanitize_default_filename("a/b\\c:d*e?f\"g<h>i|j.md"), "a_b_c_d_e_f_g_h_i_j.md");
        assert_eq!(sanitize_default_filename("  ...  "), "YPmind_export");
        assert_eq!(sanitize_default_filename("마인드맵_기획서.xlsx"), "마인드맵_기획서.xlsx");
    }

    #[test]
    fn resolves_and_ensures_extension() {
        let filters = vec![FileFilter {
            name: "Markdown 문서 (*.md)".to_string(),
            extensions: vec!["md".to_string()],
        }];
        assert_eq!(resolve_default_extension("test.MD", &filters).as_deref(), Some("md"));
        assert_eq!(resolve_default_extension("noext", &filters).as_deref(), Some("md"));
        assert_eq!(
            ensure_extension(PathBuf::from("C:\\tmp\\report"), Some("xlsx")),
            PathBuf::from("C:\\tmp\\report.xlsx")
        );
        assert_eq!(
            ensure_extension(PathBuf::from("C:\\tmp\\report.custom"), Some("xlsx")),
            PathBuf::from("C:\\tmp\\report.custom")
        );
    }
}
