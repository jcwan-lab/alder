//! A live session can select a catalog entry, never supply an endpoint or a credential.
use super::{
    tasks::{key, Status},
    ModelReceipt,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Scope {
    station_id: String,
    pub(crate) project_id: String,
    pub(super) revision: u64,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Limit {
    Unlimited,
    #[serde(untagged)]
    Limited(u32),
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Budget {
    calls: Limit,
    tokens: Limit,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Mode {
    provider: String,
    endpoint: String,
    model: String,
    effort: Option<String>,
    max_tokens: Limit,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Intent {
    plan: Option<super::work::Plan>,
    target: Option<String>,
    action: String,
    run_id: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Proposal {
    proposal_id: String,
    pub(super) project: Scope,
    intent: Intent,
    version: Option<u64>,
}

impl Proposal {
    pub(super) fn valid(&self) -> bool {
        key(&self.proposal_id)
            && (self.intent.action == "plan") == self.intent.plan.is_some()
            && match self.intent.action.as_str() {
                "plan" => {
                    self.intent.plan.as_ref().is_some_and(|p| p.valid())
                        && self.intent.run_id.is_none()
                        && self.intent.target.is_none()
                        && self.version.is_none()
                }
                "cancel" | "continue" => {
                    self.intent.run_id.as_deref().is_some_and(key)
                        && self.version.unwrap_or_default() > 0
                }
                _ => false,
            }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Read,
    Conversation {
        revision: u64,
        session: String,
        catalog: String,
        model: String,
        effort: Option<String>,
        max_tokens: Limit,
    },
    Background {
        revision: u64,
        session: String,
        catalog: String,
        model: String,
        effort: Option<String>,
        max_tokens: Limit,
        budget: Budget,
        #[serde(default)]
        restore: bool,
        profile: Option<String>,
        projects: Vec<Scope>,
    },
    Disable {
        revision: u64,
    },
    Classify {
        #[serde(default)]
        preview: bool,
        revision: u64,
        source: String,
        event_id: String,
        text: String,
    },
    Confirm {
        proposal: Proposal,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Outcome {
    event_id: String,
    kind: String,
    project_id: Option<String>,
    receipt: Option<ModelReceipt>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct TaskReceipt {
    proposal_id: String,
    run_id: String,
    status: Status,
    version: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Resume {
    profile: String,
    projects: Vec<Scope>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct State {
    resume: Option<Resume>,
    chat_revision: u64,
    background_revision: u64,
    conversation: Option<Mode>,
    background: Option<Mode>,
    budget: Budget,
    status: String,
    projects: Vec<Scope>,
    selected_project_ids: Option<Vec<String>>,
    used_calls: u64,
    used_tokens: u64,
    outcome: Option<Outcome>,
    task: Option<TaskReceipt>,
}

impl State {
    pub(super) fn matches(&self, q: &Request) -> bool {
        if !matches!(
            self.status.as_str(),
            "off" | "ready" | "refresh" | "reconnect" | "unauthorized" | "exhausted" | "failed"
        ) || self.projects.len() > 12
            || self.selected_project_ids.as_ref().is_some_and(|ids| {
                ids.is_empty()
                    || ids.len() > 12
                    || ids
                        .iter()
                        .enumerate()
                        .any(|(i, id)| !key(id) || ids[..i].contains(id))
            })
            || self
                .projects
                .iter()
                .any(|p| !key(&p.station_id) || !key(&p.project_id) || p.revision == 0)
            || self.task.is_some() != matches!(q, Request::Confirm { .. })
            || (self.outcome.is_some() && !matches!(q, Request::Classify { .. }))
        {
            return false;
        }
        match q {
            Request::Read => true,
            Request::Disable { revision } => {
                self.status == "off" && revision.checked_add(1) == Some(self.background_revision)
            }
            Request::Conversation {
                revision,
                model,
                effort,
                max_tokens,
                ..
            } => {
                revision.checked_add(1) == Some(self.chat_revision)
                    && self.conversation.as_ref().is_some_and(|m| {
                        &m.model == model && &m.effort == effort && &m.max_tokens == max_tokens
                    })
            }
            Request::Background {
                revision,
                model,
                effort,
                max_tokens,
                projects,
                budget,
                restore,
                profile,
                ..
            } => {
                revision.checked_add(u64::from(!*restore)) == Some(self.background_revision)
                    && self.resume.as_ref().map(|r| &r.profile) == profile.as_ref()
                    && self.resume.as_ref().is_none_or(|r| r.projects == *projects)
                    && projects == &self.projects
                    && budget.calls == self.budget.calls
                    && budget.tokens == self.budget.tokens
                    && self.background.as_ref().is_some_and(|m| {
                        &m.model == model && &m.effort == effort && &m.max_tokens == max_tokens
                    })
            }
            Request::Classify {
                event_id, revision, ..
            } => {
                self.background_revision == *revision
                    && self.outcome.as_ref().map_or(self.status != "ready", |o| {
                        &o.event_id == event_id
                            && matches!(
                                o.kind.as_str(),
                                "work" | "unclear" | "chatter" | "invalid" | "duplicate" | "failed"
                            )
                            && (o.kind == "work") == o.project_id.is_some()
                            && o.project_id.as_ref().map_or(true, |id| {
                                self.projects.iter().any(|p| &p.project_id == id)
                            })
                            && match &o.receipt {
                                Some(r) => self.background.as_ref().is_some_and(|m| {
                                    !r.fast && m.model == r.model && m.effort == r.effort
                                }),
                                None => {
                                    matches!(o.kind.as_str(), "invalid" | "duplicate" | "failed")
                                }
                            }
                    })
            }
            Request::Confirm { proposal } => {
                proposal.valid()
                    && self.task.as_ref().is_some_and(|t| {
                        t.proposal_id == proposal.proposal_id
                            && t.version > 0
                            && key(&t.run_id)
                            && match proposal.intent.action.as_str() {
                                "continue" => proposal.intent.run_id.as_ref() != Some(&t.run_id),
                                "cancel" => proposal.intent.run_id.as_ref() == Some(&t.run_id),
                                _ => false,
                            }
                    })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn output_limit_roundtrips_in_both_modes() {
        for op in ["conversation", "background"] {
            let mut input = json!({
                "op":op,"revision":0,"session":"session","catalog":"catalog",
                "model":"beta","max_tokens":"unlimited"
            });
            if op == "background" {
                input["budget"] = json!({"calls":20,"tokens":50000});
                input["projects"] = json!([{"station_id":"a","project_id":"b","revision":1}]);
            }
            let request: super::Request = serde_json::from_value(input.clone()).unwrap();
            assert_eq!(
                serde_json::to_value(request).unwrap()["max_tokens"],
                "unlimited"
            );
            for invalid in [json!(null), json!("512"), json!("auto"), json!(false)] {
                input["max_tokens"] = invalid;
                assert!(serde_json::from_value::<super::Request>(input.clone()).is_err());
            }
        }
    }

    #[test]
    fn daily_limits_require_explicit_unlimited() {
        for value in [json!(20), json!("unlimited")] {
            let input = json!({"calls":value, "tokens":"unlimited"});
            let budget: super::Budget = serde_json::from_value(input.clone()).unwrap();
            assert_eq!(serde_json::to_value(budget).unwrap(), input);
        }
        for invalid in [json!(null), json!("20"), json!("unknown"), json!(false)] {
            assert!(serde_json::from_value::<super::Budget>(
                json!({"calls":invalid,"tokens":50000})
            )
            .is_err());
        }
    }

    #[test]
    fn classification_must_match_event_scope_and_background_selection() {
        let project = "a".repeat(32);
        let event = "b".repeat(32);
        let q = Request::Classify {
            preview: false,
            revision: 2,
            source: "synthetic".into(),
            event_id: event.clone(),
            text: "test".into(),
        };
        let mut reply = json!({
            "chat_revision":0,"background_revision":2,
            "background":{"provider":"Ollama","endpoint":"http://127.0.0.1:11434/v1","model":"beta","max_tokens":512},
            "budget":{"calls":20,"tokens":50000},"used_calls":1,"used_tokens":1234,"status":"ready",
            "projects":[{"project_id":project,"station_id":project,"revision":1}],
            "outcome":{"event_id":event,"kind":"work","project_id":project,
                "receipt":{"model":"beta","fast":false,"history_turns":0}}
        });
        let accepts = |r: &serde_json::Value| {
            serde_json::from_value::<State>(r.clone())
                .unwrap()
                .matches(&q)
        };
        assert!(accepts(&reply));
        for invalid_ids in [json!([]), json!(["bad"]), json!([project, project])] {
            let mut invalid = reply.clone();
            invalid["selected_project_ids"] = invalid_ids;
            assert!(!accepts(&invalid));
        }
        reply["selected_project_ids"] = json!([project]);
        assert!(accepts(&reply));
        for (field, value) in [
            ("event_id", json!("c".repeat(32))),
            ("project_id", json!("c".repeat(32))),
            ("kind", json!("chatter")),
        ] {
            let mut invalid = reply.clone();
            invalid["outcome"][field] = value;
            assert!(!accepts(&invalid));
        }
        reply["outcome"]["receipt"]["model"] = json!("alpha");
        assert!(!accepts(&reply));
    }

    #[test]
    fn assistant_rejects_retired_study_proposals() {
        let mut proposal = json!({
            "proposal_id": "a".repeat(32),
            "project": {"station_id":"b".repeat(32),"project_id":"c".repeat(32),"revision":1},
            "intent": {"action":"start_sample"}
        });
        assert!(!serde_json::from_value::<Proposal>(proposal.clone())
            .unwrap()
            .valid());
        proposal["intent"]["goal"] = json!("models");
        assert!(serde_json::from_value::<Proposal>(proposal).is_err());
    }

    #[test]
    fn events_cannot_supply_a_session_or_destination() {
        for field in ["session", "endpoint", "model", "api_key"] {
            let mut invalid = json!({"op":"classify","source":"synthetic","revision":1,"event_id":"a".repeat(32),"text":"test"});
            invalid[field] = json!("override");
            assert!(serde_json::from_value::<Request>(invalid).is_err());
        }
    }
}
