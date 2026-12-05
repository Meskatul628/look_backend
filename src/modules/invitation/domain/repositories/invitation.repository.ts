import { InvitationSummaryEntity } from '../entities/invitation.entity';

export interface IInvitationRepository {
  getMyInvitation(userId: string): Promise<InvitationSummaryEntity>;
}
