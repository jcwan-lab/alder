use super::*;

fn request() -> ConnectRequest {
    ConnectRequest {
        provider: Provider::Ollama,
        endpoint: "http://localhost:11434".into(),
        model: "fixture".into(),
        api_key: None,
        use_saved: true,
        cloud_consent: false,
        remember: false,
    }
}
fn fixture() -> Record {
    let mut input = request();
    input.use_saved = false;
    input.api_key = Some(format!("synthetic-{}", std::process::id()));
    input.resolve(None).unwrap()
}

#[test]
fn all_cloud_destinations_require_explicit_consent_and_exact_hosts() {
    for provider in [
        Provider::OpenAI,
        Provider::Gemini,
        Provider::DeepSeek,
        Provider::Claude,
    ] {
        let input = || ConnectRequest {
            provider,
            endpoint: provider.cloud_endpoint().unwrap().to_owned(),
            use_saved: false,
            cloud_consent: true,
            api_key: Some(format!("synthetic-{}", std::process::id())),
            ..request()
        };
        assert!(input().resolve(None).is_ok());
        assert!(ConnectRequest {
            cloud_consent: false,
            ..input()
        }
        .resolve(None)
        .is_err());
        assert!(ConnectRequest {
            endpoint: "https://example.invalid".into(),
            ..input()
        }
        .resolve(None)
        .is_err());
        assert!(ConnectRequest {
            api_key: None,
            ..input()
        }
        .resolve(None)
        .is_err());
    }
}

#[test]
fn gemini_requires_consent_and_its_own_key_even_after_reloading() {
    let input = || ConnectRequest {
        provider: Provider::Gemini,
        endpoint: "https://generativelanguage.googleapis.com/v1beta/openai".into(),
        model: "gemini-test".into(),
        use_saved: false,
        cloud_consent: true,
        api_key: Some(format!("synthetic-{}", std::process::id())),
        remember: false,
    };
    assert!(ConnectRequest {
        cloud_consent: false,
        ..input()
    }
    .resolve(None)
    .is_err());
    assert!(ConnectRequest {
        api_key: None,
        ..input()
    }
    .resolve(None)
    .is_err());
    assert!(ConnectRequest {
        endpoint: "http://localhost:1234".into(),
        ..input()
    }
    .resolve(None)
    .is_err());
    let reload = || ConnectRequest {
        use_saved: true,
        api_key: None,
        ..input()
    };
    assert!(reload().resolve(Some(fixture())).is_err());
    let saved = input().resolve(None).unwrap();
    assert!(reload().resolve(Some(saved)).is_ok());
}

#[test]
fn reuse_requires_exact_destination_and_no_replacement_key() {
    assert!(request().resolve(Some(fixture())).is_ok());
    assert!(request().resolve(None).is_err());
    for input in [
        ConnectRequest {
            endpoint: "http://localhost:8000".into(),
            ..request()
        },
        ConnectRequest {
            model: "other".into(),
            ..request()
        },
        ConnectRequest {
            provider: Provider::Vllm,
            ..request()
        },
        ConnectRequest {
            api_key: Some("other".into()),
            ..request()
        },
    ] {
        assert!(input.resolve(Some(fixture())).is_err());
    }
}

#[test]
fn only_public_fields_leave_the_native_host() {
    let view = serde_json::to_value(fixture().view()).unwrap();
    assert_eq!(
        view,
        serde_json::json!({
            "provider": "Ollama", "endpoint": "http://localhost:11434",
            "model": "fixture", "has_key": true,"scoped":true
        })
    );
}

#[cfg(target_os = "macos")]
#[tokio::test]
#[ignore = "requires an unlocked macOS login keychain"]
async fn isolated_keychain_roundtrip() {
    let id = format!(
        "app.alder.desktop.test.{}.{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let store = ProfileStore::new(&id);
    let record = fixture();
    let key = Credential {
        binding: binding(&record.destination).unwrap(),
        api_key: record.api_key.unwrap(),
    };
    store
        .access(move |service| vault::save(service, &serde_json::to_vec(&key).unwrap()))
        .await
        .unwrap();
    let mut legacy = fixture().view();
    legacy.scoped = false;
    let result = ProfileStore::new(&id).credential(legacy).await;
    store.access(vault::delete).await.unwrap();
    assert!(result.unwrap().api_key == fixture().api_key);
}

#[test]
fn credential_is_bound_without_storing_the_profile() {
    let record = fixture();
    let key = Credential {
        binding: binding(&record.destination).unwrap(),
        api_key: record.api_key.unwrap(),
    };
    let bytes = serde_json::to_vec(&key).unwrap();
    let public = serde_json::to_value(&key).unwrap();
    assert!(public.get("destination").is_none() && public.get("provider").is_none());
    assert!(serde_json::from_slice::<Record>(&bytes).is_err());
    for other in [
        Destination {
            model: "other".into(),
            ..record.destination.clone()
        },
        Destination {
            provider: Provider::Vllm,
            ..record.destination.clone()
        },
        Destination {
            endpoint: "http://localhost:9000".into(),
            ..record.destination.clone()
        },
    ] {
        assert!(serde_json::from_slice::<Credential>(&bytes)
            .unwrap()
            .bind(other)
            .is_err());
    }
    assert!(key.bind(record.destination).is_ok());
}

#[test]
fn legacy_import_yields_only_public_metadata() {
    let legacy = serde_json::json!({
        "destination":{"provider":"Gemini","endpoint":Provider::Gemini.cloud_endpoint(),"model":"gemini-test"},
        "api_key":format!("fixture-{}",std::process::id())
    });
    let record: Record = serde_json::from_value(legacy).unwrap();
    let mut public = record.view();
    public.effort = Some("low".into());
    let serialized = serde_json::to_string(&public).unwrap();
    assert!(!serialized.contains("api_key") && !serialized.contains("fixture-"));
    let restored: ProfileView = serde_json::from_str(&serialized).unwrap();
    assert!(public == restored);
    assert!(
        serde_json::from_str::<ProfileView>(&serialized.replace("has_key", "api_key")).is_err()
    );
}

#[test]
fn provider_slots_and_forget_preserve_other_profiles() {
    let mut first = fixture().view();
    first.scoped = false;
    let mut second = fixture().view();
    second.destination.provider = Provider::Vllm;
    let initial = ProfileState {
        profile: Some(first.clone()),
        others: vec![],
    };
    let both = initial.update(Provider::Vllm, Some(second.clone()));
    assert!(both.find(Provider::Ollama) == Some(first.clone()));
    assert_ne!(
        service_name("test", &first).unwrap(),
        service_name("test", &second).unwrap()
    );
    first.scoped = true;
    assert_ne!(
        service_name("test", &first).unwrap(),
        service_name("test", &second).unwrap()
    );
    assert!(both.update(Provider::Vllm, None) == initial);
}
