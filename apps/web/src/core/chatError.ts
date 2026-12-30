import type { Copy } from "./preview/workspace";

// Only render local copy. Unrecognized errors can contain raw provider output.
export function chatError(reason: unknown): Copy {
  switch (reason) {
    case "work_chat_unsaved":
      return ["The chat is not saved in this project yet. Check local saving and retry.", "当前会话尚未保存到该项目，请检查本机保存后重试。"];
    case "work_project_changed":
      return ["The project or folder binding changed. Reopen the workflow in its original project.", "项目归属、目录绑定或项目版本已变化，请在原项目重新打开工作流。"];
    case "work_access_revoked":
      return ["This project is outside the authorized scope. Check Background settings.", "该项目不在授权范围内，请在常驻设置中核对项目授权。"];
    case "work_missing":
      return ["This workflow record was not found in the project.", "当前项目中找不到这条工作流记录。"];
    case "work_changed":
      return ["The workflow changed. Select it again from the list.", "工作流已更新，请从列表重新选择。"];
    case "work_cancelled":
      return ["This workflow was cancelled. Its context is unavailable.", "工作流已取消，无法使用其上下文。"];
    case "work_incomplete":
      return ["The workflow has no completed draft yet.", "工作流尚未生成已完成的草稿。"];
    case "work_material_missing":
      return ["The saved draft, citations or model receipt are incomplete.", "本机记录缺少有效的草稿、来源引文或模型回执。"];
    case "work_reference_expired":
      return ["The reference expired or was already used. Check it again.", "本次引用已过期或已使用，请重新核对。"];
    case "work_target_changed":
      return ["The destination chat or model changed. Check the reference again.", "目标会话或模型配置已变化，请重新核对引用。"];
    case "selection_invalid":
      return ["Refresh the model list and review your selection.", "请刷新模型列表，重新核对本轮选择。"];
    case "session_expired":
      return ["Reconnect to continue.", "连接已失效，请重新连接。"];
    case "busy":
      return ["Other requests are active. Try again shortly.", "正在处理其他请求，请稍后重试。"];
    case "plan_conflict":
    case "run_conflict":
      return ["Context changed. Review references and retry.", "项目资料或权限已变化，请重新核对本次参考后重试。"];
    case "invalid_request":
    case "frame_too_large":
      return ["Check your input and reduce references.", "请检查输入，或减少引用后重试。"];
    case "sidecar_timeout":
      return ["The local service timed out. Retry with a smaller request.", "本机服务响应超时，请缩小范围后重试。"];
    case "unavailable":
    case "sidecar_unavailable":
    case "invalid_reply":
      return ["The local service could not complete this request. Retry or restart ALDER.", "本机服务未能完成请求，请重试或重启 ALDER。"];
    case "model_auth":
      return ["Check your API key and model access in settings.", "模型服务拒绝访问，请在模型设置中检查密钥和模型权限。"];
    case "model_rate_limited":
      return ["Rate or quota limit reached. Wait or check provider usage.", "模型服务已限流或配额不足，请稍后重试或检查用量。"];
    case "model_rejected":
      return ["The provider rejected this request. Check the model and its options.", "模型服务拒绝了本次请求，请检查所选模型和参数。"];
    case "model_network":
      return ["Cannot reach the model service. Check your network.", "无法连接模型服务，请检查网络后重试。"];
    case "model_timeout":
      return ["The model service timed out. Try again shortly.", "模型服务响应超时，请稍后重试。"];
    case "model_service":
      return ["The model service is unavailable. Try again later.", "模型服务暂时不可用，请稍后重试。"];
    case "model_unavailable":
      return ["Could not read the model response. Retry or switch models.", "无法读取模型回复，请重试或切换模型。"];
    case "project_decision":
      return ["Could not interpret the model's project response. Retry or switch models.", "未能解析模型的项目查询指令，请重试或切换模型。"];
    case "project_tool":
      return ["The project tool call was invalid. Specify a file or folder and retry.", "项目工具调用无效，请明确文件或目录范围后重试。"];
    case "project_access":
      return ["Project access is unavailable. Review chat permissions.", "本次项目访问未获准或已失效，请检查会话权限。"];
    case "project_lookup":
      return ["Project lookup failed. Check folder access and retry.", "读取项目资料失败，请检查目录是否可访问后重试。"];
    case "project_summary":
      return ["The model could not finish after lookup. Narrow the query and retry.", "检索后未能生成完整答复，请缩小查询范围后重试。"];
    case "project_limit":
      return ["Project lookup reached a per-turn limit. Narrow the query.", "本轮项目查询已达到处理上限，请缩小范围或拆分问题。"];
    default:
      return ["The request failed. Try again.", "本次请求未完成，请重试。"];
  }
}
