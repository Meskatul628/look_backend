import { IInvitationRepository } from '../repositories/invitation.repository';

export class InvitationService {
  constructor(private readonly invitationRepo: IInvitationRepository) {}

  getMyInvitation(userId: string) {
    return this.invitationRepo.getMyInvitation(userId);
  }
}
