import { CreateSupportTicketInput } from '../entities/support.entity';
import { LegalConfigEntity } from '../legal-defaults';

export interface ISupportRepository {
  createTicket(
    input: CreateSupportTicketInput,
  ): Promise<{ ticketId: string; status: string; imageUrls?: string[] }>;
  findUserDisplayId?(userId: string): Promise<string | null>;
  getLegalConfig?(): Promise<LegalConfigEntity>;
}
