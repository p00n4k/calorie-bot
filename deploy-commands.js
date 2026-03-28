import 'dotenv/config';
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const commands = [
  new SlashCommandBuilder()
    .setName('meal_m')
    .setDescription('บันทึกชื่ออาหารและแคลอรี่')
    .addStringOption((option) =>
      option
        .setName('food')
        .setDescription('ชื่ออาหาร เช่น ข้าวกะเพรา')
        .setRequired(true),
    )
    .addNumberOption((option) =>
      option
        .setName('calories')
        .setDescription('จำนวนแคลอรี่')
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('meal')
    .setDescription('เพิ่มรายการอาหารและให้ Gemini ช่วยประมาณแคล')
    .addStringOption((option) =>
      option
        .setName('text')
        .setDescription('เช่น ข้าวกะเพราไก่ไข่ดาว 1 จาน')
        .setRequired(true),
    ),

  new SlashCommandBuilder().setName('today').setDescription('ดูยอดแคลวันนี้'),

  new SlashCommandBuilder()
    .setName('undo')
    .setDescription('ลบรายการล่าสุดของวันนี้'),

  new SlashCommandBuilder()
    .setName('week')
    .setDescription('ดูสรุปรายแคลอรี่ประจำสัปดาห์'),

  new SlashCommandBuilder()
    .setName('month')
    .setDescription('ดูสรุปรายแคลอรี่ประจำเดือน'),

  new SlashCommandBuilder()
    .setName('help')
    .setDescription('ดูวิธีใช้คำสั่งทั้งหมด'),
].map((command) => command.toJSON());

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

async function main() {
  try {
    console.log('Deploying slash commands...');

    await rest.put(
      Routes.applicationGuildCommands(
        process.env.DISCORD_CLIENT_ID,
        process.env.DISCORD_GUILD_ID,
      ),
      { body: commands },
    );

    console.log('Slash commands deployed successfully.');
  } catch (error) {
    console.error(error);
  }
}

main();
