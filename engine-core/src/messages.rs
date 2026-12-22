//! The messages of a conversation, shared until one changes.
//!
//! A conversation can hold thousands of messages and tens of thousands of tool results. Copying it to save it, or to answer
//! the screen, used to happen under the engine's lock and froze everything else. Here a copy of the list copies one pointer
//! per message, and changing a message moves only that one to a new place, so whoever kept the old list can tell which
//! messages changed by comparing pointers (`engine-store/src/records.rs`).
use crate::model::Message;
use serde::{Deserialize, Serialize};
use std::ops::{Bound, Deref, Index, IndexMut, RangeBounds};
use std::sync::Arc;

pub type Shared = Arc<Message>;
type Iter<'a> = std::iter::Map<std::slice::Iter<'a, Shared>, fn(&'a Shared) -> &'a Message>;
type IterMut<'a> = std::iter::Map<std::slice::IterMut<'a, Shared>, fn(&'a mut Shared) -> &'a mut Message>;
type IntoIter = std::iter::Map<std::vec::IntoIter<Shared>, fn(Shared) -> Message>;

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Messages(Vec<Shared>);

/// The same shared message needs no comparing.
impl PartialEq for Messages {
    fn eq(&self, other: &Self) -> bool {
        self.0.len() == other.0.len() && self.0.iter().zip(&other.0).all(|(a, b)| Arc::ptr_eq(a, b) || a == b)
    }
}

impl Messages {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn iter(&self) -> Iter<'_> {
        self.0.iter().map(|m| &**m)
    }
    /// Every message this yields counts as changed: to change one, use [`Messages::find_mut`].
    pub fn iter_mut(&mut self) -> IterMut<'_> {
        self.0.iter_mut().map(Arc::make_mut)
    }
    pub fn find_mut(&mut self, wanted: impl FnMut(&Message) -> bool) -> Option<&mut Message> {
        let at = self.iter().position(wanted)?;
        self.get_mut(at)
    }
    /// Like [`Messages::find_mut`], from the newest.
    pub fn rfind_mut(&mut self, wanted: impl FnMut(&Message) -> bool) -> Option<&mut Message> {
        let at = self.iter().rposition(wanted)?;
        self.get_mut(at)
    }
    /// Changes only the messages `wanted` picks; the others stay shared.
    pub fn change(&mut self, mut wanted: impl FnMut(&Message) -> bool, mut change: impl FnMut(&mut Message)) {
        for m in &mut self.0 {
            if wanted(m) {
                change(Arc::make_mut(m));
            }
        }
    }
    pub fn first(&self) -> Option<&Message> {
        self.0.first().map(|m| &**m)
    }
    pub fn last(&self) -> Option<&Message> {
        self.0.last().map(|m| &**m)
    }
    pub fn last_mut(&mut self) -> Option<&mut Message> {
        self.0.last_mut().map(Arc::make_mut)
    }
    pub fn first_mut(&mut self) -> Option<&mut Message> {
        self.0.first_mut().map(Arc::make_mut)
    }
    pub fn get(&self, at: usize) -> Option<&Message> {
        self.0.get(at).map(|m| &**m)
    }
    pub fn get_mut(&mut self, at: usize) -> Option<&mut Message> {
        self.0.get_mut(at).map(Arc::make_mut)
    }
    pub fn push(&mut self, m: impl Into<Shared>) {
        self.0.push(m.into());
    }
    pub fn insert(&mut self, at: usize, m: impl Into<Shared>) {
        self.0.insert(at, m.into());
    }
    pub fn remove(&mut self, at: usize) -> Message {
        Arc::unwrap_or_clone(self.0.remove(at))
    }
    pub fn pop(&mut self) -> Option<Message> {
        self.0.pop().map(Arc::unwrap_or_clone)
    }
    pub fn clear(&mut self) {
        self.0.clear();
    }
    pub fn truncate(&mut self, len: usize) {
        self.0.truncate(len);
    }
    pub fn retain(&mut self, mut keep: impl FnMut(&Message) -> bool) {
        self.0.retain(|m| keep(m));
    }
    pub fn drain(&mut self, range: impl RangeBounds<usize>) -> impl Iterator<Item = Message> + '_ {
        self.0.drain(range).map(Arc::unwrap_or_clone)
    }
    /// The messages as shared handles, to put in another list without copying them.
    pub fn iter_shared(&self) -> impl Iterator<Item = Shared> + '_ {
        self.0.iter().cloned()
    }
    /// The messages in `range`, still shared with these.
    pub fn part(&self, range: impl RangeBounds<usize>) -> Messages {
        let from = match range.start_bound() {
            Bound::Included(n) => *n,
            Bound::Excluded(n) => n + 1,
            Bound::Unbounded => 0,
        };
        let to = match range.end_bound() {
            Bound::Included(n) => n + 1,
            Bound::Excluded(n) => *n,
            Bound::Unbounded => self.0.len(),
        };
        Messages(self.0[from..to].to_vec())
    }
}

/// Reading a run of messages (`&c.messages[a..]`) gives the shared handles, which read like messages.
impl Deref for Messages {
    type Target = [Shared];
    fn deref(&self) -> &[Shared] {
        &self.0
    }
}

impl Index<usize> for Messages {
    type Output = Message;
    fn index(&self, at: usize) -> &Message {
        &self.0[at]
    }
}
impl IndexMut<usize> for Messages {
    fn index_mut(&mut self, at: usize) -> &mut Message {
        Arc::make_mut(&mut self.0[at])
    }
}

macro_rules! ranges {
    ($($range:ty),*) => {$(
        impl Index<$range> for Messages {
            type Output = [Shared];
            fn index(&self, range: $range) -> &[Shared] {
                &self.0[range]
            }
        }
    )*};
}
ranges!(
    std::ops::Range<usize>,
    std::ops::RangeFrom<usize>,
    std::ops::RangeTo<usize>,
    std::ops::RangeInclusive<usize>,
    std::ops::RangeToInclusive<usize>,
    std::ops::RangeFull
);

impl<M: Into<Shared>> From<Vec<M>> for Messages {
    fn from(messages: Vec<M>) -> Self {
        messages.into_iter().collect()
    }
}
impl From<&[Shared]> for Messages {
    fn from(messages: &[Shared]) -> Self {
        Self(messages.to_vec())
    }
}
impl<M: Into<Shared>> FromIterator<M> for Messages {
    fn from_iter<T: IntoIterator<Item = M>>(messages: T) -> Self {
        Self(messages.into_iter().map(Into::into).collect())
    }
}
impl<M: Into<Shared>> Extend<M> for Messages {
    fn extend<T: IntoIterator<Item = M>>(&mut self, messages: T) {
        self.0.extend(messages.into_iter().map(Into::into));
    }
}
impl IntoIterator for Messages {
    type Item = Message;
    type IntoIter = IntoIter;
    fn into_iter(self) -> IntoIter {
        self.0.into_iter().map(Arc::unwrap_or_clone)
    }
}
impl<'a> IntoIterator for &'a Messages {
    type Item = &'a Message;
    type IntoIter = Iter<'a>;
    fn into_iter(self) -> Iter<'a> {
        self.iter()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Role;

    fn list(n: usize) -> Messages {
        (0..n).map(|i| Message::new(i.to_string(), Role::User, format!("words {i}"), i as u64)).collect()
    }

    #[test]
    fn a_change_moves_only_the_message_it_touches() {
        let mut live = list(3);
        let kept = live.clone();
        live.find_mut(|m| m.id == "1").unwrap().text = "new".into();
        let same: Vec<bool> = live.0.iter().zip(&kept.0).map(|(a, b)| Arc::ptr_eq(a, b)).collect();
        assert_eq!(same, [true, false, true]);
        assert_eq!(kept[1].text, "words 1", "the copy never sees the change");
    }

    #[test]
    fn a_change_is_seen_by_who_only_remembers_the_place() {
        let mut live = list(2);
        let seen: Vec<_> = live.0.iter().map(Arc::downgrade).collect();
        live[0].text = "new".into();
        assert!(seen[0].upgrade().is_none(), "the changed message moved");
        assert!(seen[1].upgrade().is_some_and(|m| Arc::ptr_eq(&m, &live.0[1])));
    }

    #[test]
    fn changing_some_leaves_the_others_shared() {
        let mut live = list(3);
        let kept = live.clone();
        live.change(|m| m.at == 2, |m| m.closed = true);
        assert!(live[2].closed && Arc::ptr_eq(&live.0[0], &kept.0[0]) && Arc::ptr_eq(&live.0[1], &kept.0[1]));
    }

    #[test]
    fn it_reads_and_writes_as_the_plain_list_it_replaced() {
        let live = list(2);
        let text = serde_json::to_string(&live).unwrap();
        let plain: Vec<Message> = serde_json::from_str(&text).unwrap();
        assert_eq!(plain[1].text, "words 1");
        assert_eq!(serde_json::from_str::<Messages>(&text).unwrap(), live);
    }
}
