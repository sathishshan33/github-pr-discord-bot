import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  Message,
  TextChannel,
  NewsChannel,
  ThreadChannel,
  InteractionContextType,
  ApplicationIntegrationType,
} from 'discord.js';

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

type CleanableChannel = TextChannel | NewsChannel | ThreadChannel;

function isCleanableChannel(channel: unknown): channel is CleanableChannel {
  return (
    channel !== null &&
    typeof channel === 'object' &&
    'messages' in channel &&
    'bulkDelete' in channel
  );
}

async function deleteIndividually(messages: Message[]): Promise<number> {
  let deleted = 0;
  for (const msg of messages) {
    try {
      await msg.delete();
      deleted++;
    } catch {
      // Ignore messages that were already deleted or cannot be deleted
    }
  }
  return deleted;
}

export const cleanCommand = {
  data: new SlashCommandBuilder()
    .setName('clean')
    .setDescription('Delete messages sent by this bot in the current channel')
    .setContexts([InteractionContextType.Guild])
    .setIntegrationTypes([ApplicationIntegrationType.GuildInstall])
    .addIntegerOption(option =>
      option
        .setName('limit')
        .setDescription('Maximum number of recent messages to scan (default: 100, max: 500)')
        .setMinValue(1)
        .setMaxValue(500)
        .setRequired(false)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    if (!interaction.guildId || !interaction.channel) {
      await interaction.reply({
        content: '❌ This command can only be used inside a server channel.',
        ephemeral: true,
      });
      return;
    }

    if (!isCleanableChannel(interaction.channel)) {
      await interaction.reply({
        content: '❌ Cannot clean messages in this channel type.',
        ephemeral: true,
      });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    const scanLimit = interaction.options.getInteger('limit') ?? 100;
    const botId = interaction.client.user.id;
    const channel = interaction.channel;

    let scanned = 0;
    let beforeId: string | undefined;
    const botMessages: Message[] = [];

    while (scanned < scanLimit) {
      const batchSize = Math.min(100, scanLimit - scanned);
      const fetched = await channel.messages.fetch({
        limit: batchSize,
        ...(beforeId ? { before: beforeId } : {}),
      });

      if (fetched.size === 0) break;

      scanned += fetched.size;
      beforeId = fetched.last()?.id;

      for (const msg of fetched.values()) {
        if (msg.author.id === botId) {
          botMessages.push(msg);
        }
      }

      if (fetched.size < batchSize) break;
    }

    if (botMessages.length === 0) {
      await interaction.editReply({
        content: `ℹ️ No bot messages found in the last ${scanned} message(s).`,
      });
      return;
    }

    const cutoff = Date.now() - FOURTEEN_DAYS_MS;
    const recentMessages = botMessages.filter(m => m.createdTimestamp > cutoff);
    const olderMessages = botMessages.filter(m => m.createdTimestamp <= cutoff);

    let deletedCount = 0;

    if (recentMessages.length >= 2) {
      try {
        const bulkDeleted = await channel.bulkDelete(recentMessages, true);
        deletedCount += bulkDeleted.size;
      } catch {
        // Fallback if bot lacks ManageMessages permission required by bulkDelete
        deletedCount += await deleteIndividually(recentMessages);
      }
    } else if (recentMessages.length === 1) {
      deletedCount += await deleteIndividually(recentMessages);
    }

    if (olderMessages.length > 0) {
      deletedCount += await deleteIndividually(olderMessages);
    }

    await interaction.editReply({
      content: `🧹 Deleted **${deletedCount}** bot message(s) in <#${interaction.channelId}>.`,
    });
  },
};
