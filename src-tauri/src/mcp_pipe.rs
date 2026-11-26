use std::{io, mem::size_of};
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL},
        Security::{
            Authorization::ConvertSidToStringSidW, GetTokenInformation, TokenLogonSid,
            TOKEN_GROUPS, TOKEN_QUERY,
        },
        System::Threading::{GetCurrentProcess, OpenProcessToken},
    },
};

pub const REQUEST_LIMIT: u64 = 1024 * 1024;
pub const RESPONSE_LIMIT: u64 = 6 * 1024 * 1024;

pub fn endpoint() -> io::Result<(String, String)> {
    struct Token(HANDLE);
    impl Drop for Token {
        fn drop(&mut self) {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
    // TokenLogonSid returns TOKEN_GROUPS with one SID scoped to the current logon.
    unsafe {
        let mut token = Token(HANDLE::default());
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token.0)?;
        let mut size = 0;
        let _ = GetTokenInformation(token.0, TokenLogonSid, None, 0, &mut size);
        if size < size_of::<TOKEN_GROUPS>() as u32 {
            return Err(io::Error::other("无法读取 Windows 登录会话 SID"));
        }
        let mut groups = vec![0usize; (size as usize).div_ceil(size_of::<usize>())];
        GetTokenInformation(
            token.0,
            TokenLogonSid,
            Some(groups.as_mut_ptr().cast()),
            size,
            &mut size,
        )?;
        let groups = &*groups.as_ptr().cast::<TOKEN_GROUPS>();
        if groups.GroupCount != 1 {
            return Err(io::Error::other("Windows 登录会话 SID 无效"));
        }
        let mut sid = PWSTR::null();
        ConvertSidToStringSidW(groups.Groups[0].Sid, &mut sid)?;
        let text = sid.to_string();
        LocalFree(Some(HLOCAL(sid.0.cast())));
        let sid = text.map_err(io::Error::other)?;
        let name = format!(r"\\.\pipe\gpt-img-studio-mcp-v1-{sid}");
        Ok((name, sid))
    }
}
