export interface UploadedDocumentFile {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}

export interface ResellerApplicationInput {
  userId: string;
  fullName: string;
  phone: string;
  gender: 'Male' | 'Female' | 'Other';
  dateOfBirth: string;
  selfieUrl?: string;
  nidFrontUrl?: string;
  nidBackUrl?: string;
  selfieFile?: UploadedDocumentFile;
  nidFrontFile?: UploadedDocumentFile;
  nidBackFile?: UploadedDocumentFile;
}

export interface ResellerApplicationEntity {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  fullName: string;
  phone: string;
  gender: 'Male' | 'Female' | 'Other';
  dateOfBirth: string;
  selfieUrl: string;
  nidFrontUrl: string;
  nidBackUrl: string;
  adminNote: string | null;
  createdAt: string;
}
