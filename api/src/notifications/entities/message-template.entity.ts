import { Check, Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { oneOf } from '../../database/money.transformer';
import { CHANNELS } from './notification.entity';

/** message_templates: the text for each event and channel. */
@Entity('message_templates')
@Unique('UQ_message_templates_event_channel', ['event', 'channel'])
@Check(oneOf('channel', CHANNELS))
export class MessageTemplateEntity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar' })
  event!: string;

  @Column({ type: 'varchar' })
  channel!: (typeof CHANNELS)[number];

  @Column({ type: 'text' })
  text!: string;
}
