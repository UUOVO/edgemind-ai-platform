/** 少数第三方包未提供可被 node16 解析的声明，这里做最小声明以免污染业务代码 */

declare module 'unpdf' {
  export function extractText(
    pdf: unknown,
    options?: { mergePages?: boolean }
  ): Promise<{ totalPages: number; text: string | string[]; metadata?: Record<string, unknown> }>
  export function getDocumentProxy(data: Uint8Array): Promise<unknown>
}

declare module '@aws-sdk/client-s3' {
  export class S3Client {
    constructor(config?: Record<string, unknown>)
    send(command: unknown): Promise<{ Body?: { transformToByteArray(): Promise<Uint8Array> } }>
  }
  export class PutObjectCommand {
    constructor(input: Record<string, unknown>)
  }
  export class GetObjectCommand {
    constructor(input: Record<string, unknown>)
  }
  export class DeleteObjectCommand {
    constructor(input: Record<string, unknown>)
  }
}
