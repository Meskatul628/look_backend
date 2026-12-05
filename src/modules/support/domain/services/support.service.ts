import { CreateSupportTicketInput } from '../entities/support.entity';
import { ISupportRepository } from '../repositories/support.repository';

export class SupportService {
  constructor(private readonly supportRepo: ISupportRepository) {}

  createTicket(input: CreateSupportTicketInput) {
    return this.supportRepo.createTicket(input);
  }
}
