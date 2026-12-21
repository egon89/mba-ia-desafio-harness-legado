// Arquivo recebido para anexar, já sem nada do transporte (multer, Request).
export interface UploadedFile {
  originalName: string
  mimeType: string
  size: number
  buffer: Buffer
}
