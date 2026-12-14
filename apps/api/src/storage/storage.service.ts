import { Inject, Injectable, Logger } from '@nestjs/common'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { APP_CONFIG, AppConfig } from '../config/app-config'

/**
 * 对象存储抽象：默认落本地磁盘，配置 STORAGE_DRIVER=s3 时切换到 S3 / MinIO。
 * 业务层只依赖 put/get/delete，部署形态变化不影响上层。
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name)
  private s3?: import('@aws-sdk/client-s3').S3Client

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get driver(): 'local' | 's3' {
    return this.config.storage.driver === 's3' ? 's3' : 'local'
  }

  private async s3Client(): Promise<import('@aws-sdk/client-s3').S3Client> {
    if (this.s3) return this.s3
    const { S3Client } = await import('@aws-sdk/client-s3')
    this.s3 = new S3Client({
      region: this.config.storage.region ?? 'us-east-1',
      endpoint: this.config.storage.endpoint,
      forcePathStyle: Boolean(this.config.storage.endpoint),
      credentials:
        this.config.storage.accessKeyId && this.config.storage.secretAccessKey
          ? {
              accessKeyId: this.config.storage.accessKeyId,
              secretAccessKey: this.config.storage.secretAccessKey
            }
          : undefined
    })
    return this.s3
  }

  private localPath(key: string): string {
    const root = resolve(this.config.storage.localDir)
    return join(root, key.replace(/\.\./g, '_'))
  }

  async put(key: string, body: Buffer, contentType = 'application/octet-stream'): Promise<void> {
    if (this.driver === 's3') {
      const { PutObjectCommand } = await import('@aws-sdk/client-s3')
      const client = await this.s3Client()
      await client.send(
        new PutObjectCommand({
          Bucket: this.config.storage.bucket,
          Key: key,
          Body: body,
          ContentType: contentType
        })
      )
      return
    }

    const target = this.localPath(key)
    if (!existsSync(dirname(target))) await mkdir(dirname(target), { recursive: true })
    await writeFile(target, body)
  }

  async get(key: string): Promise<Buffer> {
    if (this.driver === 's3') {
      const { GetObjectCommand } = await import('@aws-sdk/client-s3')
      const client = await this.s3Client()
      const response = await client.send(
        new GetObjectCommand({ Bucket: this.config.storage.bucket, Key: key })
      )
      const bytes = await response.Body?.transformToByteArray()
      if (!bytes) throw new Error(`对象不存在：${key}`)
      return Buffer.from(bytes)
    }
    return readFile(this.localPath(key))
  }

  async delete(key: string): Promise<void> {
    try {
      if (this.driver === 's3') {
        const { DeleteObjectCommand } = await import('@aws-sdk/client-s3')
        const client = await this.s3Client()
        await client.send(
          new DeleteObjectCommand({ Bucket: this.config.storage.bucket, Key: key })
        )
        return
      }
      await rm(this.localPath(key), { force: true })
    } catch (error) {
      this.logger.warn(`删除对象失败 ${key}：${error instanceof Error ? error.message : error}`)
    }
  }
}
