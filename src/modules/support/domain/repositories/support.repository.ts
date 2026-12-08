import { CreateSupportTicketInput } from '../entities/support.entity';

export interface ISupportRepository {
  createTicket(input: CreateSupportTicketInput): Promise<{ ticketId: string; status: string }>;
  findUserDisplayId?(userId: string): Promise<string | null>;
}
