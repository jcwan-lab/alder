//! The CLI's private payloads stop here. Never serialize a message or an Open ID to React.
use super::{cli::SCOPES, Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

fn decode<T: serde::de::DeserializeOwned>(data: &[u8]) -> Result<T> {
    serde_json::from_slice(data).map_err(|_| Error::Format)
}

fn valid(id: &str, prefix: &str) -> bool {
    id.strip_prefix(prefix).is_some_and(|v| {
        !v.is_empty()
            && v.len() <= 128
            && v.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

#[derive(Deserialize)]
struct Status {
    brand: String,
    identities: Identities,
}
#[derive(Deserialize)]
struct Identities {
    user: User,
}
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct User {
    available: bool,
    pub open_id: String,
    pub user_name: String,
    scope: String,
}

impl User {
    pub fn groups(&self) -> bool {
        super::cli::GROUP_SCOPES.split_whitespace().all(|scope| {
            self.scope
                .split(|c: char| c.is_whitespace() || c == ',')
                .any(|value| value == scope)
        })
    }
    pub fn permitted(&self) -> bool {
        SCOPES.split_whitespace().all(|s| {
            self.scope
                .split(|c: char| c.is_whitespace() || c == ',')
                .any(|a| a == s)
        })
    }
}

pub(super) fn account(data: &[u8]) -> Result<Option<User>> {
    let status: Status = decode(data)?;
    if status.brand != "feishu" {
        return Err(Error::Setup);
    }
    let user = status.identities.user;
    if !user.available {
        return Ok(None);
    }
    if !valid(&user.open_id, "ou_") {
        return Err(Error::Format);
    }
    Ok(Some(user))
}

#[derive(Deserialize)]
struct Response<T> {
    ok: bool,
    identity: String,
    data: T,
}

fn response<T: serde::de::DeserializeOwned>(data: &[u8]) -> Result<T> {
    let result: Response<T> = decode(data)?;
    if !result.ok || result.identity != "user" {
        return Err(Error::Permission);
    }
    Ok(result.data)
}

#[derive(Deserialize)]
struct Contacts {
    users: Vec<Contact>,
}

#[derive(Deserialize, Serialize, Clone)]
pub(crate) struct Contact {
    #[serde(skip_serializing)]
    pub open_id: String,
    #[serde(skip_serializing)]
    pub p2p_chat_id: String,
    #[serde(skip_serializing)]
    has_chatted: bool,
    #[serde(skip_serializing)]
    is_cross_tenant: bool,
    pub localized_name: String,
    pub department: String,
}

pub(super) fn contacts(data: &[u8], me: &str) -> Result<Vec<Contact>> {
    let rows: Contacts = response(data)?;
    let mut ids = HashSet::new();
    let mut chats = HashSet::new();
    let mut result = Vec::new();
    for row in rows.users {
        if !row.has_chatted || row.is_cross_tenant || row.open_id == me {
            continue;
        }
        if !valid(&row.open_id, "ou_")
            || !valid(&row.p2p_chat_id, "oc_")
            || row.localized_name.trim().is_empty()
            || row.localized_name == row.open_id
            || !ids.insert(row.open_id.clone())
            || !chats.insert(row.p2p_chat_id.clone())
        {
            return Err(Error::Format);
        }
        result.push(row);
    }
    Ok(result)
}

#[derive(Deserialize)]
struct DirectChats {
    p2p_chats: Vec<DirectChat>,
}

#[derive(Deserialize)]
struct DirectChat {
    chat_id: String,
    chatter_id: Option<String>,
}

// This request always contains exactly one ID, taken from the signed-in user.
pub(super) fn self_chat(data: &[u8], owner: &str) -> Result<String> {
    let chats: DirectChats = response(data)?;
    let [chat] = chats.p2p_chats.as_slice() else {
        return Err(Error::SelfChat);
    };
    if !valid(&chat.chat_id, "oc_") || chat.chatter_id.as_deref().is_some_and(|id| id != owner) {
        return Err(Error::Format);
    }
    Ok(chat.chat_id.clone())
}

pub(super) fn self_contact(data: &[u8], owner: &str) -> Result<String> {
    let rows: Contacts = response(data)?;
    let mut matches = rows.users.into_iter().filter(|c| c.open_id == owner);
    let row = matches.next().ok_or(Error::SelfChat)?;
    if matches.next().is_some()
        || !row.has_chatted
        || row.is_cross_tenant
        || !valid(&row.p2p_chat_id, "oc_")
    {
        return Err(Error::SelfChat);
    }
    Ok(row.p2p_chat_id)
}

#[derive(Deserialize)]
struct Messages {
    items: Vec<Message>,
    has_more: bool,
    page_token: Option<String>,
}
#[derive(Deserialize)]
struct Message {
    message_id: Option<String>,
    root_id: Option<String>,
    parent_id: Option<String>,
    chat_id: String,
    sender: Sender,
    mentions: Option<Vec<Mention>>,
    create_time: String,
    msg_type: String,
    #[serde(default)]
    deleted: bool,
    body: Option<Body>,
}
#[derive(Deserialize)]
struct Mention {
    id: Option<String>,
    key: Option<String>,
}
#[derive(Deserialize)]
struct Sender {
    id: String,
    name: Option<String>,
    sender_type: String,
}
#[derive(Deserialize)]
struct Body {
    content: String,
}
#[derive(Deserialize)]
struct Text {
    text: String,
}

#[derive(Serialize)]
pub(crate) struct Receipt {
    pub received_at: Option<u64>,
    pub truncated: bool,
}

pub(super) fn receipt(data: &[u8], peer: &Contact, start: u64, end: u64) -> Result<Receipt> {
    let rows: Messages = response(data)?;
    let mut received_at = None;
    for msg in rows.items {
        if msg.chat_id != peer.p2p_chat_id {
            return Err(Error::Format);
        }
        if msg.deleted
            || msg.msg_type != "text"
            || msg.sender.sender_type != "user"
            || msg.sender.id != peer.open_id
        {
            continue;
        }
        let at = msg.create_time.parse::<u64>().map_err(|_| Error::Format)?;
        if !(start..=end).contains(&at) {
            continue;
        }
        let body = msg.body.ok_or(Error::Format)?;
        let value: Text = decode(body.content.as_bytes())?;
        if !value.text.trim().is_empty() {
            received_at = Some(at.max(received_at.unwrap_or_default()));
        }
    }
    Ok(Receipt {
        received_at,
        truncated: rows.has_more,
    })
}

#[derive(Deserialize)]
struct Groups {
    chats: Vec<Group>,
}

#[derive(Deserialize)]
struct Group {
    name: String,
    chat_id: String,
    external: Option<bool>,
    chat_mode: Option<String>,
}

pub(super) fn groups(data: &[u8]) -> Result<Vec<(String, String)>> {
    let rows: Groups = response(data)?;
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for group in rows.chats {
        if group.external == Some(true) || group.chat_mode.as_deref() == Some("p2p") {
            continue;
        }
        if group.name.trim().is_empty()
            || !valid(&group.chat_id, "oc_")
            || !seen.insert(group.chat_id.clone())
        {
            return Err(Error::Format);
        }
        result.push((group.name, group.chat_id));
    }
    Ok(result)
}

use crate::sidecar::feishu::{Incoming, Route};

pub(super) struct Page {
    pub records: Vec<Incoming>,
    pub next: Option<String>,
}

pub(super) fn page(
    data: &[u8],
    me: &str,
    include_self: bool,
    route: &Route,
    start: u64,
    end: u64,
) -> Result<Page> {
    let rows: Messages = response(data)?;
    let next = if rows.has_more {
        Some(
            rows.page_token
                .filter(|t| !t.is_empty() && t.len() <= 2048)
                .ok_or(Error::Format)?,
        )
    } else {
        None
    };
    let mut records = Vec::new();
    for msg in rows.items {
        if msg.chat_id != route.chat_id {
            return Err(Error::Format);
        }
        let created = msg.create_time.parse::<u64>().map_err(|_| Error::Format)?;
        let allowed_sender = if msg.sender.id == me {
            include_self
        } else {
            route
                .peer
                .as_ref()
                .is_none_or(|peer| peer == &msg.sender.id)
        };
        if !(start..end).contains(&created)
            || msg.deleted
            || msg.msg_type != "text"
            || msg.sender.sender_type != "user"
            || !allowed_sender
        {
            continue;
        }
        let Some(body) = msg.body else { continue };
        let value: Text = decode(body.content.as_bytes())?;
        let text = value.text.as_str();
        if text.trim().is_empty() || text.chars().count() > 4000 {
            continue;
        }
        let message_id = msg
            .message_id
            .filter(|id| valid(id, "om_"))
            .ok_or(Error::Format)?;
        if !valid(&msg.sender.id, "ou_") {
            return Err(Error::Format);
        }
        // Only pass the placeholder whose account ID matches the signed-in user.
        let mention = msg
            .mentions
            .unwrap_or_default()
            .into_iter()
            .filter(|m| m.id.as_deref() == Some(me))
            .filter_map(|m| m.key)
            .find(|key| {
                key.strip_prefix("@_user_").is_some_and(|digits| {
                    (1..=10).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
                }) && text.match_indices(key.as_str()).any(|(start, _)| {
                    !text[start + key.len()..].starts_with(|c: char| c.is_ascii_digit())
                })
            });
        records.push(Incoming {
            mention,
            chat_id: msg.chat_id,
            message_id,
            created,
            text: text.to_owned(),
            sender_name: msg.sender.name.filter(|n| {
                !n.trim().is_empty()
                    && !n.starts_with("ou_")
                    && n.chars().count() <= 64
                    && !n.chars().any(char::is_control)
            }),
            sender: msg.sender.id,
            root: msg.root_id.filter(|id| valid(id, "om_")),
            parent: msg.parent_id.filter(|id| valid(id, "om_")),
        });
    }
    Ok(Page { records, next })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, to_vec};
    #[test]
    fn user_group_search_excludes_direct_and_external() {
        let mut body = json!({"ok":true,"identity":"user","data":{"chats":[{"chat_id":"oc_t","name":"Team","external":false},{"chat_id":"oc_ext","name":"External","external":true},{"chat_id":"oc_direct","name":"DM","chat_mode":"p2p"}]}});
        assert_eq!(
            groups(&to_vec(&body).unwrap()).unwrap(),
            vec![("Team".into(), "oc_t".into())]
        );
        body["identity"] = "bot".into();
        assert_eq!(groups(&to_vec(&body).unwrap()), Err(Error::Permission));
    }
    #[test]
    fn inbound_text_is_scoped_by_sender_time_and_chat() {
        let mut route = Route {
            chat_id: "oc_t".into(),
            peer: Some("ou_peer".into()),
            project_ids: vec![],
            trigger: Default::default(),
            follow_thread: false,
        };
        let msg = |sender: &str, time: &str| json!({"chat_id":"oc_t","message_id":"om_msg","sender":{"sender_type":"user","id":sender},"create_time":time,"msg_type":"text","body":{"content":json!({"text":" sample "}).to_string()}});
        let mut body = json!({"ok":true,"identity":"user","data":{"items":[msg("ou_me","1200"),msg("ou_peer","1200"),msg("ou_other","1200"),msg("ou_peer","2000")],"has_more":true,"page_token":"next"}});
        let parse = |data: &serde_json::Value, r: &Route| {
            page(&to_vec(data).unwrap(), "ou_me", false, r, 1000, 2000)
        };
        let batch = parse(&body, &route).unwrap();
        assert_eq!(batch.next.as_deref(), Some("next"));
        assert_eq!(batch.records.len(), 1);
        assert_eq!(batch.records[0].text, " sample ");
        let with_self = |r: &Route| {
            page(&to_vec(&body).unwrap(), "ou_me", true, r, 1000, 2000)
                .unwrap()
                .records
                .into_iter()
                .map(|row| row.sender)
                .collect::<Vec<_>>()
        };
        assert_eq!(with_self(&route), ["ou_me", "ou_peer"]);
        route.peer = None;
        assert_eq!(with_self(&route), ["ou_me", "ou_peer", "ou_other"]);
        assert_eq!(parse(&body, &route).unwrap().records.len(), 2);
        let peer = &mut body["data"]["items"][1];
        peer["body"]["content"] = json!({"text":"@_user_1 please investigate"})
            .to_string()
            .into();
        peer["mentions"] = json!([{"key":"@_user_1","id":"ou_other"}]);
        assert!(parse(&body, &route).unwrap().records[0].mention.is_none());
        body["data"]["items"][1]["mentions"][0]["id"] = "ou_me".into();
        assert_eq!(
            parse(&body, &route).unwrap().records[0].mention.as_deref(),
            Some("@_user_1")
        );
        body["data"]["items"][1]["body"]["content"] =
            json!({"text":"@_user_10 please investigate"})
                .to_string()
                .into();
        assert!(parse(&body, &route).unwrap().records[0].mention.is_none());
        body["data"]["items"][0]["chat_id"] = "oc_other".into();
        assert!(parse(&body, &route).is_err());
    }
}
