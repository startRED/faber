//! The ends of pipes Node reads and writes itself, and the command line's channel.

use crate::process::Stream;
use crate::{closed, fail, lock};
use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::sync::Mutex;

/// One end of a pipe on its way to a `net.Socket`, which owns it from `fd()` on. Dropped before that, it closes.
#[napi]
pub struct RawEnd {
    stream: Mutex<Option<Stream>>,
    in_own_tree: bool,
}

impl From<Stream> for RawEnd {
    fn from(stream: Stream) -> Self {
        Self { stream: Mutex::new(Some(stream)), in_own_tree: false }
    }
}

#[napi]
impl RawEnd {
    #[napi]
    pub fn fd(&self) -> Result<i32> {
        let stream = lock(&self.stream).take().ok_or_else(closed)?;
        #[cfg(windows)]
        return faber_winproc::node_fd(stream).map_err(fail);
        #[cfg(unix)]
        {
            let _ = fail;
            Ok(std::os::fd::IntoRawFd::into_raw_fd(stream))
        }
    }
    #[napi]
    pub fn in_own_tree(&self) -> bool {
        self.in_own_tree
    }
}

/// Node's own sockets serve and join the channel on macOS and Linux; what is missing there is the peer's account.
#[cfg(windows)]
mod user_pipe {
    use super::*;
    use crate::{Later, Notify, later};
    use faber_winproc::{PipeClient, StopPipe, UserPipe};
    use napi::threadsafe_function::ThreadsafeFunctionCallMode::NonBlocking;

    #[napi]
    pub struct RawPipeServer {
        stop: StopPipe,
    }

    #[napi]
    impl RawPipeServer {
        #[napi]
        pub fn close(&self) {
            self.stop.stop();
        }
    }

    impl Drop for RawPipeServer {
        fn drop(&mut self) {
            self.stop.stop();
        }
    }

    #[napi]
    pub fn listen_user_pipe(name: String, on_client: Function<RawEnd, ()>) -> Result<Later<RawPipeServer>> {
        let on_client: Notify<RawEnd> = on_client.build_threadsafe_function::<RawEnd>().build()?;
        Ok(later(move || {
            let mut pipe = UserPipe::serve(&name)?;
            let stop = pipe.stopper();
            std::thread::Builder::new().name("faber-channel".into()).stack_size(256 * 1024).spawn(move || {
                while let Some(client) = pipe.accept() {
                    // A program an AI started is held to an AI's limits whatever it says of itself; one that cannot be asked too.
                    let in_own_tree = PipeClient::of(&client).map_or(true, |client| crate::process::in_own_tree(&client));
                    let end = RawEnd { stream: Mutex::new(Some(client)), in_own_tree };
                    if on_client.call(end, NonBlocking) != Status::Ok {
                        break;
                    }
                }
            })?;
            Ok(RawPipeServer { stop })
        }))
    }

    #[napi]
    pub fn connect_user_pipe(name: String) -> Later<RawEnd> {
        later(move || Ok(faber_winproc::open_user_pipe(&name)?.into()))
    }
}
