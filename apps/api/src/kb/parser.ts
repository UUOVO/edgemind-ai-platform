import { BadRequestException } from '@nestjs/common'

export interface ParsedDocument {
  pages: string[]
  mime: string
}

/**
 * 文档解析：PDF 按页保留页码，DOCX 提取正文，纯文本直读。
 * 解析器只依赖 Buffer，便于 Worker 与 API 进程复用。
 */
export async function parseDocument(
  buffer: Buffer,
  mime: string,
  fileName: string
): Promise<ParsedDocument> {
  const lower = fileName.toLowerCase()
  const isPdf = mime === 'application/pdf' || lower.endsWith('.pdf')
  const isDocx =
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.docx')
  const isText =
    mime.startsWith('text/') ||
    /\.(txt|md|markdown|csv|json|log|ya?ml)$/i.test(lower) ||
    mime === 'application/json'

  if (isPdf) {
    const { extractText, getDocumentProxy } = await import('unpdf')
    const pdf = await getDocumentProxy(new Uint8Array(buffer))
    const result = await extractText(pdf, { mergePages: false })
    const pages = Array.isArray(result.text) ? result.text : [String(result.text)]
    return { pages: pages.map(normalizeText), mime: 'application/pdf' }
  }

  if (isDocx) {
    const mammoth = await import('mammoth')
    const result = await mammoth.extractRawText({ buffer })
    return { pages: [normalizeText(result.value)], mime }
  }

  if (isText) {
    return { pages: [normalizeText(buffer.toString('utf8'))], mime: mime || 'text/plain' }
  }

  throw new BadRequestException(`暂不支持的文件类型：${mime || fileName}（支持 PDF / DOCX / TXT / MD）`)
}

function normalizeText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
