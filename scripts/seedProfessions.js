const path = require('path');

require('dotenv').config({
  path: path.resolve(__dirname, '../.env')
});

const mongoose = require('mongoose');
const Profession = require('../models/Profession');

const professions = [
  'Farmer', 'Student', 'Labour', 'Agricultural Labourer',
'Teacher', 'Government Employee', 'Private Employee',
'Business', 'Self Employed', 'Homemaker',
'Healthcare Worker', 'Engineer', 'Doctor', 'Lawyer',
'Shopkeeper', 'Driver', 'Retired', 'Unemployed',

// Additional professions
'Software Engineer', 'IT Professional', 'Police Officer',
'Army Personnel', 'Nurse', 'Pharmacist', 'Accountant',
'Bank Employee', 'Electrician', 'Plumber', 'Carpenter',
'Mechanic', 'Professor', 'Social Worker', 'Tailor',
'Security Guard', 'Freelancer', 'Content Creator',
'Fisherman', 'Daily Wage Worker', 'Other'
];

async function seedProfessions() {
  const mongoURI = process.env.MONGODB_URI || process.env.MONGO_URI;

  if (!mongoURI) {
    throw new Error('MongoDB URI is missing in .env file');
  }

  await mongoose.connect(mongoURI);

  console.log('MongoDB connected successfully');

  await Profession.bulkWrite(
    professions.map((name) => ({
      updateOne: {
        filter: { name },
        update: { $setOnInsert: { name } },
        upsert: true
      }
    }))
  );

  console.log(`Profession catalog ready (${professions.length} options).`);

  await mongoose.disconnect();
}

seedProfessions().catch(async (error) => {
  console.error('Could not seed professions:', error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});