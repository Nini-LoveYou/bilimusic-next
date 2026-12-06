//! Windows DPAPI-backed storage for the Bilibili login session.
//!
//! The session file contains the serialized cookie jar. On Windows it is
//! protected with the current user's DPAPI key, so copying the file to
//! another user or machine does not expose the cookies. Non-Windows builds
//! keep the payload as-is; production builds target Windows.

const MAGIC: &[u8; 5] = b"BMSC1";

pub fn seal(data: &[u8]) -> Result<Vec<u8>, String> {
    let protected = platform::protect(data)?;
    let mut output = Vec::with_capacity(MAGIC.len() + protected.len());
    output.extend_from_slice(MAGIC);
    output.extend_from_slice(&protected);
    Ok(output)
}

pub fn open(data: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let Some(payload) = data.strip_prefix(MAGIC) else {
        return Ok(None);
    };
    platform::unprotect(payload).map(Some)
}

#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::ptr;

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    unsafe extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            description: *const u16,
            optional_entropy: *const DataBlob,
            reserved: *const c_void,
            prompt: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;

        fn CryptUnprotectData(
            data_in: *const DataBlob,
            description: *mut *mut u16,
            optional_entropy: *const DataBlob,
            reserved: *const c_void,
            prompt: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(memory: *mut c_void) -> *mut c_void;
    }

    fn input_blob(data: &[u8]) -> DataBlob {
        DataBlob {
            cb_data: data.len() as u32,
            pb_data: data.as_ptr() as *mut u8,
        }
    }

    fn take_blob(blob: DataBlob) -> Vec<u8> {
        let bytes = if blob.pb_data.is_null() || blob.cb_data == 0 {
            Vec::new()
        } else {
            unsafe { std::slice::from_raw_parts(blob.pb_data, blob.cb_data as usize).to_vec() }
        };
        if !blob.pb_data.is_null() {
            unsafe {
                LocalFree(blob.pb_data as *mut c_void);
            }
        }
        bytes
    }

    pub fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
        if data.is_empty() {
            return Ok(Vec::new());
        }
        let input = input_blob(data);
        let mut output = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err("无法使用 Windows DPAPI 加密 B站登录信息。".into());
        }
        Ok(take_blob(output))
    }

    pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
        if data.is_empty() {
            return Ok(Vec::new());
        }
        let input = input_blob(data);
        let mut output = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err("无法使用 Windows DPAPI 解密 B站登录信息。".into());
        }
        Ok(take_blob(output))
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
        Ok(data.to_vec())
    }

    pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
        Ok(data.to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_and_opens_session_bytes() {
        let payload = br#"[{"name":"SESSDATA","value":"token"}]"#;
        let sealed = seal(payload).expect("seal");
        assert!(sealed.starts_with(MAGIC));
        let opened = open(&sealed).expect("open").expect("magic");
        assert_eq!(opened, payload);
    }

    #[test]
    fn leaves_legacy_plaintext_untouched() {
        assert!(open(b"[]").expect("open").is_none());
    }
}
