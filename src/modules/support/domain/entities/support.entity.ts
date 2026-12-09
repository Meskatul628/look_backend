export interface UploadedSupportImage {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}

export interface CreateSupportTicketInput {
  userId: string;
  email: string;
  subject: string;
  message: string;
  images?: UploadedSupportImage[];
}
