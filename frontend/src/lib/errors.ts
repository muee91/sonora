/**
 * Translates raw network / HTTP / backend exceptions into plain, actionable bilingual messages
 * for desktop workspace views so users never see raw English stack/fetch failures.
 */
export function formatDesktopError(err: unknown, isZh: boolean): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const msg = raw.trim()

  if (
    !msg ||
    /failed to fetch|networkerror|load failed|fetch failed|err_connection|econnrefused/i.test(msg)
  ) {
    return isZh
      ? '无法连接本地引擎服务，请确认 Sonora 正常运行后重试。'
      : 'Unable to reach the local engine service. Check that Sonora is running and retry.'
  }

  if (/timed?\s*out|timeout|504|gateway/i.test(msg)) {
    return isZh
      ? '生成或请求超时：模型可能正在首次加载，请稍后重试；若台词较长可改用「长篇剧本」。'
      : 'Request timed out — the model may still be warming up. Retry shortly or split long scripts.'
  }

  if (
    /^HTTP\s*(400|422)\b|\b(400|422)\b|validation error|invalid (input|param|request|format)/i.test(
      msg,
    )
  ) {
    return isZh
      ? '输入参数或音频格式有误，请检查内容后重试。'
      : 'Invalid input or audio format. Check your parameters and retry.'
  }

  if (/^HTTP\s*401\b|\b401\b/i.test(msg)) {
    return isZh
      ? '认证失败或 API Key 无效，请在「引擎与设置 → 引擎与模型」检查配置。'
      : 'Authentication failed or invalid API key. Check "Engines & Settings → Engines & Models".'
  }

  if (/^HTTP\s*403\b|\b403\b/i.test(msg)) {
    return isZh
      ? '没有权限执行该操作或访问受限，请检查文件/目录权限或 API 额度。'
      : 'Access denied. Check folder permissions or API quota.'
  }

  if (/^HTTP\s*404\b|\b404\b/i.test(msg)) {
    return isZh
      ? '请求的音频文件或接口不存在，可能已被移动或清理。'
      : 'Requested audio file or endpoint was not found.'
  }

  if (/^HTTP\s*409\b|\b409\b/i.test(msg)) {
    return isZh
      ? '引擎正在执行其他生成任务，请等待完成后重试。'
      : 'Another generation task is currently running. Wait for it to finish and retry.'
  }

  if (/^HTTP\s*413\b|\b413\b/i.test(msg)) {
    return isZh
      ? '输入内容或音频文件过大，请裁剪后重试。'
      : 'Input or audio file is too large. Trim it and retry.'
  }

  if (/^HTTP\s*429\b|\b429\b/i.test(msg)) {
    return isZh
      ? '请求过于频繁或额度达到上限，请稍后再试。'
      : 'Too many requests or rate limit reached. Wait a moment and retry.'
  }

  if (/^HTTP\s*5\d\d\b|internal server error|bad gateway|service unavailable/i.test(msg)) {
    return isZh
      ? '本地引擎处理异常，请重试；若反复出现请重启 Sonora。'
      : 'Local engine encountered an error. Retry or restart Sonora.'
  }

  if (/traceback|exception|errno|enoent|sigkill|segfault/i.test(msg) && !/[\u4e00-\u9fff]/.test(msg)) {
    return isZh
      ? '本地处理出错，请检查模型是否完整或重启 Sonora 后重试。'
      : 'Local processing failed. Verify the model installation or restart Sonora.'
  }

  if (/ffmpeg/i.test(msg) && !/[\u4e00-\u9fff]/.test(msg)) {
    return isZh
      ? '音频转码或处理失败，请确认音频文件未损坏或更换常见格式（WAV / MP3 / M4A）重试。'
      : 'Audio conversion failed. Ensure the file is valid or try WAV / MP3 / M4A.'
  }

  if (/[\u4e00-\u9fff]/.test(msg)) {
    return msg
  }

  return isZh
    ? '操作未能完成，请重试或重启 Sonora 后再试。'
    : 'Action could not be completed. Please retry or restart Sonora.'
}
