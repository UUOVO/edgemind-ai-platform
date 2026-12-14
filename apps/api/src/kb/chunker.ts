export interface ChunkDraft {
  idx: number
  page: number
  content: string
  tokenLen: number
}

export interface ChunkOptions {
  size?: number
  overlap?: number
}

/**
 * 递归切分：段落 → 句子 → 字符兜底，块间保留 overlap 字符，保证语义连续。
 * 每块携带页码，检索结果可直接回跳原文。
 */
export function chunkPages(pages: string[], options: ChunkOptions = {}): ChunkDraft[] {
  const size = options.size ?? 480
  const overlap = Math.min(options.overlap ?? 80, Math.floor(size / 2))
  const drafts: ChunkDraft[] = []
  let idx = 0

  pages.forEach((pageText, pageIndex) => {
    const text = pageText.trim()
    if (!text) return
    for (const content of splitRecursive(text, size, overlap)) {
      const trimmed = content.trim()
      if (trimmed.length < 12) continue
      drafts.push({ idx, page: pageIndex + 1, content: trimmed, tokenLen: trimmed.length })
      idx += 1
    }
  })

  return drafts
}

function splitRecursive(text: string, size: number, overlap: number): string[] {
  if (text.length <= size) return [text]

  const paragraphs = text.split(/\n{2,}/).filter(Boolean)
  const units: string[] = []
  for (const paragraph of paragraphs) {
    if (paragraph.length <= size) {
      units.push(paragraph)
      continue
    }
    const sentences = paragraph.split(/(?<=[。！？；!?;\n])/).filter(Boolean)
    for (const sentence of sentences) {
      if (sentence.length <= size) units.push(sentence)
      else for (let index = 0; index < sentence.length; index += size) units.push(sentence.slice(index, index + size))
    }
  }

  const chunks: string[] = []
  let current = ''
  for (const unit of units) {
    if (!current) {
      current = unit
      continue
    }
    if (current.length + unit.length + 1 <= size) {
      current += `\n${unit}`
    } else {
      chunks.push(current)
      const tail = overlap > 0 ? current.slice(-overlap) : ''
      current = tail ? `${tail}\n${unit}` : unit
    }
  }
  if (current.trim()) chunks.push(current)
  return chunks
}
