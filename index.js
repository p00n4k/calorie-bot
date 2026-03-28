import 'dotenv/config';
import { Client, GatewayIntentBits, Events } from 'discord.js';
import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import { createClient } from '@supabase/supabase-js';

// --- Supabase Setup ---
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY,
);
const DAILY_CALORIE_LIMIT = 2200;

// --- Discord Client Setup ---
const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

// --- Gemini API Setup ---
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

// --- Helper Functions ---

async function estimateCaloriesFromText(foodText) {
  const schema = {
    type: SchemaType.OBJECT,
    properties: {
      items: {
        type: SchemaType.ARRAY,
        items: {
          type: SchemaType.OBJECT,
          properties: {
            name: { type: SchemaType.STRING },
            quantity: { type: SchemaType.STRING },
            calories: { type: SchemaType.NUMBER },
          },
          required: ['name', 'quantity', 'calories'],
        },
      },
      total_calories: { type: SchemaType.NUMBER },
      note: { type: SchemaType.STRING },
      nutrition_summary: { type: SchemaType.STRING },
    },
    required: ['items', 'total_calories', 'note', 'nutrition_summary'],
  };

  const model = genAI.getGenerativeModel({
    model: GEMINI_MODEL,
    systemInstruction:
      'คุณเป็นผู้ช่วยประเมินแคลอรี่อาหารไทยและสรุปข้อมูลโภชนาการเบื้องต้น ตอบกลับเป็น JSON เท่านั้น โดยต้องประเมินรายการอาหาร ปริมาณ แคลอรี่รวม พร้อมสรุปโภชนาการแบบสั้น เช่น โปรตีน คาร์บ ไขมัน หรือข้อสังเกตเรื่องสมดุลอาหาร หากไม่แน่ใจให้ระบุว่าเป็นค่าประมาณ',
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: schema,
    },
  });

  const result = await model.generateContent(`ประเมิน: ${foodText}`);
  return JSON.parse(result.response.text());
}

function getTodayDateRange() {
  const today = new Date().toISOString().split('T')[0];

  return {
    start: `${today}T00:00:00Z`,
    end: `${today}T23:59:59Z`,
  };
}

async function getTodayTotalCalories(username) {
  const { start, end } = getTodayDateRange();

  const { data, error } = await supabase
    .from('calorie_logs')
    .select('cal')
    .eq('username', username)
    .gte('datetime', start)
    .lte('datetime', end);

  if (error) throw error;

  return (data ?? []).reduce((sum, row) => sum + row.cal, 0);
}

function buildDailyLimitMessage(totalCaloriesToday) {
  const remainingCalories = DAILY_CALORIE_LIMIT - totalCaloriesToday;

  if (remainingCalories >= 0) {
    return (
      `🧮 วันนี้กินไปแล้ว: **${totalCaloriesToday} / ${DAILY_CALORIE_LIMIT} kcal**\n` +
      `✅ กินได้อีก: **${remainingCalories} kcal**`
    );
  }

  return (
    `🧮 วันนี้กินไปแล้ว: **${totalCaloriesToday} / ${DAILY_CALORIE_LIMIT} kcal**\n` +
    `⚠️ เกินเป้ารายวันแล้ว: **${Math.abs(remainingCalories)} kcal**`
  );
}

// --- Discord Event Listeners ---

client.once(Events.ClientReady, () => {
  console.log('✅ Bot with Supabase is ready!');
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  // --- คำสั่ง /meal_m ---
  if (interaction.commandName === 'meal_m') {
    try {
      await interaction.deferReply();
      const food = interaction.options.getString('food', true);
      const calories = interaction.options.getNumber('calories', true);

      const { error } = await supabase.from('calorie_logs').insert([
        {
          username: interaction.user.username,
          user_input: food,
          gemini_output: null,
          cal: calories,
        },
      ]);

      if (error) throw error;

      const totalCaloriesToday = await getTodayTotalCalories(
        interaction.user.username,
      );

      await interaction.editReply(
        `🍴 บันทึกเรียบร้อย: **${food}** - **${calories} kcal**\n` +
          `${buildDailyLimitMessage(totalCaloriesToday)}`,
      );
    } catch (err) {
      console.error(err);
      await interaction.editReply('❌ เกิดข้อผิดพลาดในการบันทึกข้อมูล');
    }
  }

  // --- คำสั่ง /meal (Gemini) ---
  if (interaction.commandName === 'meal') {
    try {
      await interaction.deferReply();
      const text = interaction.options.getString('text', true);

      const aiResult = await estimateCaloriesFromText(text);

      const { error } = await supabase.from('calorie_logs').insert([
        {
          username: interaction.user.username,
          user_input: text,
          gemini_output: JSON.stringify(aiResult.items),
          cal: aiResult.total_calories,
        },
      ]);

      if (error) throw error;

      const totalCaloriesToday = await getTodayTotalCalories(
        interaction.user.username,
      );

      await interaction.editReply(
        `🍴 บันทึกเรียบร้อย: **${aiResult.total_calories} kcal**\n` +
          `💡 ${aiResult.note}\n` +
          `🥗 ${aiResult.nutrition_summary}\n` +
          `${buildDailyLimitMessage(totalCaloriesToday)}`,
      );
    } catch (err) {
      console.error(err);
      await interaction.editReply('❌ เกิดข้อผิดพลาดในการบันทึกข้อมูล');
    }
  }

  // --- คำสั่ง /today ---
  if (interaction.commandName === 'today') {
    try {
      // ดึงข้อมูลเฉพาะของวันนี้ (เปรียบเทียบจากวันที่ใน TIMESTAMPTZ)
      const today = new Date().toISOString().split('T')[0];

      const { data, error } = await supabase
        .from('calorie_logs')
        .select('cal, user_input')
        .eq('username', interaction.user.username)
        .gte('datetime', `${today}T00:00:00Z`)
        .lte('datetime', `${today}T23:59:59Z`);

      if (error) throw error;

      if (!data || data.length === 0) {
        return await interaction.reply('วันนี้ยังไม่มีรายการบันทึกครับ');
      }

      const totalCal = data.reduce((sum, row) => sum + row.cal, 0);
      const list = data
        .map((row, i) => `${i + 1}. ${row.user_input} (${row.cal} kcal)`)
        .join('\n');

      await interaction.reply(
        `📋 **รายการวันนี้**\n${list}\n\n🔥 รวม: **${totalCal} kcal**\n${buildDailyLimitMessage(totalCal)}`,
      );
    } catch (err) {
      console.error(err);
      await interaction.reply('❌ ไม่สามารถดึงข้อมูลได้');
    }
  }

  // --- คำสั่ง /undo ---
  if (interaction.commandName === 'undo') {
    try {
      // หา ID ล่าสุดของ User นี้แล้วลบออก
      const { data: lastItem, error: fetchError } = await supabase
        .from('calorie_logs')
        .select('id, user_input')
        .eq('username', interaction.user.username)
        .order('id', { ascending: false })
        .limit(1)
        .single();

      if (fetchError || !lastItem) {
        return await interaction.reply('ไม่พบรายการที่จะลบครับ');
      }

      const { error: deleteError } = await supabase
        .from('calorie_logs')
        .delete()
        .eq('id', lastItem.id);

      if (deleteError) throw deleteError;

      await interaction.reply(
        `🗑️ ลบรายการล่าสุด: **"${lastItem.user_input}"** เรียบร้อย`,
      );
    } catch (err) {
      console.error(err);
      await interaction.reply('❌ เกิดข้อผิดพลาดในการลบข้อมูล');
    }
  }

  // --- คำสั่ง /week ---
  if (interaction.commandName === 'week') {
    try {
      const today = new Date();
      const startOfWeek = new Date(today);
      startOfWeek.setDate(today.getDate() - today.getDay()); // Start from Sunday
      const startDateStr = startOfWeek.toISOString().split('T')[0];
      const endDateStr = today.toISOString().split('T')[0];

      const { data, error } = await supabase
        .from('calorie_logs')
        .select('cal, user_input, datetime')
        .eq('username', interaction.user.username)
        .gte('datetime', `${startDateStr}T00:00:00Z`)
        .lte('datetime', `${endDateStr}T23:59:59Z`)
        .order('datetime');

      if (error) throw error;

      if (!data || data.length === 0) {
        return await interaction.reply('สัปดาห์นี้ยังไม่มีรายการบันทึกครับ');
      }

      // Group by date
      const dailyData = {};
      data.forEach((row) => {
        const date = row.datetime.split('T')[0];
        if (!dailyData[date]) dailyData[date] = { items: [], total: 0 };
        dailyData[date].items.push(`${row.user_input} (${row.cal} kcal)`);
        dailyData[date].total += row.cal;
      });

      const totalCalWeek = data.reduce((sum, row) => sum + row.cal, 0);
      const avgCalWeek = Math.round(
        totalCalWeek / Object.keys(dailyData).length,
      );

      let summary = '📊 **รายสรุปรายสัปดาห์**\n\n';
      Object.entries(dailyData).forEach(([date, dayData]) => {
        const dayName = new Date(date).toLocaleDateString('th-TH', {
          weekday: 'short',
        });
        summary += `${dayName} (${date}): **${dayData.total} kcal**\n`;
      });

      summary += `\n🔥 **รวมทั้งสัปดาห์: ${totalCalWeek} kcal**\n`;
      summary += `📈 **เฉลี่ยต่อวัน: ${avgCalWeek} kcal**`;

      await interaction.reply(summary);
    } catch (err) {
      console.error(err);
      await interaction.reply('❌ ไม่สามารถดึงข้อมูลได้');
    }
  }

  // --- คำสั่ง /month ---
  if (interaction.commandName === 'month') {
    try {
      const today = new Date();
      const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
      const startDateStr = startOfMonth.toISOString().split('T')[0];
      const endDateStr = today.toISOString().split('T')[0];

      const { data, error } = await supabase
        .from('calorie_logs')
        .select('cal, user_input, datetime')
        .eq('username', interaction.user.username)
        .gte('datetime', `${startDateStr}T00:00:00Z`)
        .lte('datetime', `${endDateStr}T23:59:59Z`)
        .order('datetime');

      if (error) throw error;

      if (!data || data.length === 0) {
        return await interaction.reply('เดือนนี้ยังไม่มีรายการบันทึกครับ');
      }

      // Group by date
      const dailyData = {};
      data.forEach((row) => {
        const date = row.datetime.split('T')[0];
        if (!dailyData[date]) dailyData[date] = { items: [], total: 0 };
        dailyData[date].items.push(`${row.user_input} (${row.cal} kcal)`);
        dailyData[date].total += row.cal;
      });

      const totalCalMonth = data.reduce((sum, row) => sum + row.cal, 0);
      const avgCalMonth = Math.round(
        totalCalMonth / Object.keys(dailyData).length,
      );
      const maxDayData = Object.entries(dailyData).reduce(
        (max, [date, dayData]) =>
          dayData.total > (max.total || 0)
            ? { date, total: dayData.total }
            : max,
        {},
      );

      let summary = '📊 **รายสรุปรายเดือน**\n\n';

      // Show only summary for month (to keep message short)
      Object.entries(dailyData)
        .slice(0, 10)
        .forEach(([date, dayData]) => {
          summary += `${date}: **${dayData.total} kcal**\n`;
        });

      if (Object.keys(dailyData).length > 10) {
        summary += `... และอีก ${Object.keys(dailyData).length - 10} วัน\n`;
      }

      summary += `\n🔥 **รวมทั้งเดือน: ${totalCalMonth} kcal**\n`;
      summary += `📈 **เฉลี่ยต่อวัน: ${avgCalMonth} kcal**\n`;
      summary += `🏆 **วันที่สูงสุด: ${maxDayData.date} (${maxDayData.total} kcal)**`;

      await interaction.reply(summary);
    } catch (err) {
      console.error(err);
      await interaction.reply('❌ ไม่สามารถดึงข้อมูลได้');
    }
  }

  // --- คำสั่ง /help ---
  if (interaction.commandName === 'help') {
    const helpText = `
📚 **คำสั่งทั้งหมดของ Calorie Bot**


🍽️ **/meal_m** - บันทึกอาหารและแคลอรี่
   ใช้เมื่อคุณรู้จำนวนแคลอรี่แล้ว
   ตัวอย่าง: \`/meal_m food:ข้าวกะเพรา calories:200\`

🤖 **/meal** - ประเมินแคลอรี่และสรุปโภชนาการ
  ใช้ Gemini AI เพื่อวิเคราะห์อาหารจากคำบรรยาย พร้อมสรุปโภชนาการเบื้องต้น
   ตัวอย่าง: \`/meal text:ข้าวกะเพราไก่ไข่ดาว 1 จาน\`

📋 **/today** - ดูรายการอาหารของวันนี้
   แสดงรายการและยอดแคลอรี่รวม

📊 **/week** - ดูสรุปรายสัปดาห์
   แสดงแคลอรี่รายวัน สรุปทั้งสัปดาห์ และเฉลี่ยต่อวัน

📈 **/month** - ดูสรุปรายเดือน
   แสดงแคลอรี่ 10 วันแรก สรุปทั้งเดือน เฉลี่ย และวันที่สูงสุด

🗑️ **/undo** - ลบรายการล่าสุด
   ลบบันทึกของวันนี้ที่เพิ่มเข้ามาล่าสุด

❓ **/help** - แสดงหน้านี้
    `.trim();
    await interaction.reply(helpText);
  }
});

client.login(process.env.DISCORD_TOKEN);
