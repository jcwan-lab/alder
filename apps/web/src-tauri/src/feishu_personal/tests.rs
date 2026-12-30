use super::*;
use serde_json::{json, Value};

fn contacts() -> Vec<Contact> {
    wire::contacts(&serde_json::to_vec(&json!({"ok":true,"identity":"user","data":{"users":[
        {"open_id":"ou_peer","localized_name":"Alex","p2p_chat_id":"oc_private","department":"R&D","has_chatted":true,"is_cross_tenant":false},
        {"open_id":"ou_me","localized_name":"Me","p2p_chat_id":"oc_self","department":"","has_chatted":true,"is_cross_tenant":false},
        {"open_id":"ou_other","localized_name":"External","p2p_chat_id":"oc_out","department":"","has_chatted":true,"is_cross_tenant":true}
    ]}})).unwrap(),"ou_me").unwrap()
}

#[test]
fn self_chat_lookup_checks_account_and_rejects_ambiguous_responses() {
    let encode = |data: Value| {
        serde_json::to_vec(&json!({"identity":"user","ok":true,"data":data})).unwrap()
    };
    let query = |items: Value| wire::self_chat(&encode(json!({"p2p_chats":items})), "ou_me");
    assert_eq!(query(json!([{"chat_id":"oc_self"}])).unwrap(), "oc_self");
    assert!(query(json!([])).is_err());
    assert!(query(json!([{"chat_id":"oc_peer","chatter_id":"ou_peer"}])).is_err());
    assert!(query(json!([{"chat_id":"oc_a"},{"chat_id":"oc_b"}])).is_err());
    let mut peer = json!({"open_id":"ou_peer","localized_name":"Same","p2p_chat_id":"oc_peer",
        "department":"","has_chatted":true,"is_cross_tenant":false});
    let lookup = |rows: Value| wire::self_contact(&encode(json!({"users":rows})), "ou_me");
    assert!(lookup(json!([peer])).is_err());
    peer["open_id"] = json!("ou_me");
    peer["p2p_chat_id"] = json!("oc_self");
    assert_eq!(lookup(json!([peer])).unwrap(), "oc_self");
}

#[test]
fn minimal_scope_no_bot_fallback() {
    let mut status = json!({"brand":"feishu","identities":{"bot":{"available":true},"user":{"available":false}}});
    let parse = |v: &Value| wire::account(&serde_json::to_vec(v).unwrap()).unwrap();
    assert!(parse(&status).is_none());
    status["identities"]["user"] =
        json!({"available":true,"openId":"ou_me","scope":"contact:user:search"});
    assert!(!parse(&status).unwrap().permitted());
    status["identities"]["user"]["scope"] = json!(cli::SCOPES);
    assert!(parse(&status).unwrap().permitted());
    assert!(!cli::SCOPES.contains("group"));
    assert!(!cli::SCOPES.contains("send"));
}

#[test]
fn user_bound_single_conversation_with_expiry() {
    let mut session = Session::default();
    let view = session.bind("ou_me", contacts());
    assert_eq!(session.people.len(), 1);
    let payload = serde_json::to_string(&view).unwrap();
    assert!(!payload.contains("ou_peer") && !payload.contains("oc_private"));
    assert!(session.start("ou_other", 1, 0, 1000).is_err());
    assert!(session.start("ou_me", 1, 10, 1000).is_err());
    session.start("ou_me", 1, 0, 1000).unwrap();
    assert!(session.target("ou_me", 1, 2000).is_err());
    assert!(session.target("ou_other", 2, 2000).is_err());
    assert!(session.target("ou_me", 2, 999).is_err());
    assert!(session.target("ou_me", 2, 601001).is_err());
    assert_eq!(
        session.target("ou_me", 2, 1500).unwrap().0.open_id,
        "ou_peer"
    );
    session.clear();
    assert!(session.target("ou_me", 2, 1500).is_err());
}

fn incoming() -> Value {
    json!({"chat_id":"oc_private","sender":{"id":"ou_peer","sender_type":"user"},"create_time":"1200",
        "msg_type":"text","deleted":false,"body":{"content":json!({"text":"private sample"}).to_string()}})
}

fn check(msg: Value) -> Result<Receipt> {
    let data = json!({"ok":true,"identity":"user","data":{"items":[msg],"has_more":false}});
    wire::receipt(
        &serde_json::to_vec(&data).unwrap(),
        &contacts()[0],
        1100,
        1300,
    )
}

#[test]
fn only_readable_new_inbound_text_is_evidence() {
    let receipt = check(incoming()).unwrap();
    assert_eq!(receipt.received_at, Some(1200));
    assert_eq!(
        serde_json::to_value(receipt).unwrap(),
        json!({"received_at":1200,"truncated":false})
    );
    for (key, value) in [
        ("sender", json!({"id":"ou_me","sender_type":"user"})),
        ("sender", json!({"id":"ou_peer","sender_type":"app"})),
        ("create_time", json!("1099")),
        ("create_time", json!("1301")),
        ("deleted", json!(true)),
        ("msg_type", json!("image")),
        ("body", json!({"content":"{\"text\":\" \"}"})),
    ] {
        let mut message = incoming();
        message[key] = value;
        assert!(check(message).unwrap().received_at.is_none());
    }
    for (key, value) in [
        ("chat_id", json!("oc_wrong")),
        ("body", Value::Null),
        ("body", json!({"content":"redacted"})),
    ] {
        let mut message = incoming();
        message[key] = value;
        assert!(check(message).is_err());
    }
}

#[test]
fn reject_untrusted_scope_or_payload() {
    for request in [
        json!({"op":"start","generation":1,"index":0,"chat_id":"oc_wrong"}),
        json!({"op":"check","generation":1,"start":0}),
        json!({"op":"check"}),
        json!({"op":"execute"}),
    ] {
        assert!(serde_json::from_value::<Request>(request).is_err());
    }
    for identity in ["bot", "unknown"] {
        let data = json!({"ok":true,"identity":identity,"data":{"users":[]}});
        assert!(wire::contacts(&serde_json::to_vec(&data).unwrap(), "ou_me").is_err());
    }
    let peer = json!({"open_id":"ou_peer","localized_name":"Alex","p2p_chat_id":"oc_private","department":"","has_chatted":true,"is_cross_tenant":false});
    let data = json!({"ok":true,"identity":"user","data":{"users":[peer,peer]}});
    assert!(wire::contacts(&serde_json::to_vec(&data).unwrap(), "ou_me").is_err());
}

// Stand-in executable checks the exact subprocess boundary without real credentials or network.
#[cfg(unix)]
#[tokio::test]
async fn isolated_cli_checks_one_named_conversation_only_on_demand() {
    use std::os::unix::fs::PermissionsExt;
    let home = std::env::temp_dir().join(format!(
        "alder-personal-{}-{}",
        std::process::id(),
        now().unwrap()
    ));
    std::fs::create_dir(&home).unwrap();
    let binary = home.join("fake-cli");
    std::fs::write(home.join("config.json"), "{}").unwrap();
    std::fs::write(&binary,r#"#!/bin/sh
set -eu
test -f "$LARKSUITE_CLI_CONFIG_DIR/config.json"
case "$1 $2" in
  "auth status")
    echo '{"brand":"feishu","identities":{"user":{"available":true,"openId":"ou_me","userName":"Lee","scope":"contact:user:search im:message:readonly im:message.p2p_msg:get_as_user"}}}'
    ;;
  "contact +search-user")
    test "$3 $4" = "--as user"
    echo '{"ok":true,"identity":"user","data":{"users":[{"open_id":"ou_peer","localized_name":"Alex","p2p_chat_id":"oc_private","department":"Test","has_chatted":true,"is_cross_tenant":false}]}}'
    ;;
  "api GET")
    test "$3 $4 $5 $6" = "/open-apis/im/v1/messages --as user --params"
    printf '%s' "$7" > params.json
    cat incoming.json
    ;;
  *) exit 1 ;;
esac
"#).unwrap();
    std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o700)).unwrap();
    let personal = Personal {
        cli: Cli {
            home: home.clone(),
            binary,
        },
        session: Mutex::default(),
        cancel: watch::channel(()).0,
        monitor: Mutex::default(),
    };
    assert!(matches!(
        personal.handle(Request::Status {}).await.unwrap(),
        View::Account {
            permitted: true,
            ..
        }
    ));
    let View::Choices { generation, .. } = personal
        .handle(Request::Search {
            name: "Alex".into(),
        })
        .await
        .unwrap()
    else {
        panic!("missing results")
    };
    let View::Testing { generation, .. } = personal
        .handle(Request::Start {
            generation,
            index: 0,
        })
        .await
        .unwrap()
    else {
        panic!("test did not start")
    };
    assert!(!home.join("params.json").exists());
    let at = now().unwrap() - 1000;
    personal.session.lock().await.test = Some((0, at - 1000));
    let mut msg = incoming();
    msg["create_time"] = json!(at.to_string());
    std::fs::write(
        home.join("incoming.json"),
        json!({"ok":true,"identity":"user","data":{"items":[msg],"has_more":false}}).to_string(),
    )
    .unwrap();
    let result = personal
        .handle(Request::Check { generation })
        .await
        .unwrap();
    let params: Value =
        serde_json::from_slice(&std::fs::read(home.join("params.json")).unwrap()).unwrap();
    assert_eq!(params["container_id"], "oc_private");
    assert_eq!(params["page_size"], 20);
    assert_eq!(params["start_time"], (at - 1000).div_ceil(1000).to_string());
    let output = serde_json::to_value(result).unwrap();
    assert_eq!(output["receipt"]["received_at"], at);
    assert!(!output.to_string().contains("private sample"));
    assert!(matches!(
        personal.handle(Request::Check { generation }).await,
        Err(Error::Expired)
    ));
    std::fs::remove_dir_all(home).unwrap();
}
