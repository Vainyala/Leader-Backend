const states = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh',
  'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab',
  'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttarakhand', 'Uttar Pradesh',
  'West Bengal', 'Andaman & Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman & Diu',
  'The NCT of Delhi', 'Jammu & Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'
];
const skills = ['Communication', 'Research', 'Writing', 'Data entry', 'Design',
  'Social media', 'Teaching', 'Event coordination', 'Computer skills'];
const interests = ['Event organising', 'Media & social media', 'Legal & advocacy',
  'Medical & blood donation', 'Education & forums', 'Seva & relief work', 'Fundraising',
  'Yatra coordination'];

function field(name, label, type = 'text', options = {}) {
  return { name, label, type, ...options };
}

const personal = [
  field('full_name', 'Full Name', 'text', { required: true }),
  field('father_or_husband_name', 'Father’s / Husband’s Name'),
  field('date_of_birth', 'Date of Birth', 'date'),
  field('gender', 'Gender', 'select', { options: ['Male', 'Female', 'Other'] }),
  field('blood_group', 'Blood Group', 'select', {
    options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Not confirmed']
  }),
  field('occupation', 'Occupation', 'select', {
    options: ['Student', 'Business / Self-employed', 'Service / Job', 'Agriculture',
      'Homemaker', 'Retired', 'Other']
  })
];
const contact = [
  field('mobile', 'Mobile Number', 'tel', { required: true }),
  field('whatsapp', 'WhatsApp Number', 'tel'),
  field('email', 'Email Address', 'email'),
  field('pin_code', 'PIN Code', 'pin'),
  field('address', 'Full Address', 'textarea'),
  field('state', 'State / UT', 'select', { options: states, required: true }),
  field('district', 'District', 'district', { depends_on: 'state', required: true })
];
const education = [
  field('qualification', 'Highest Qualification'),
  field('institution', 'Institution'),
  field('course', 'Course / Specialization'),
  field('completion_year', 'Completion Year', 'year'),
  field('grade', 'Grade / CGPA'),
  field('percentage', 'Percentage', 'percentage'),
  field('skills', 'Skills', 'multiselect', { options: skills }),
  field('other_skills', 'Other Skills', 'textarea')
];
const commonApplication = [
  { title: 'Personal Details', fields: personal },
  { title: 'Education & Skills', fields: education },
  { title: 'Contact & Address', fields: contact },
  { title: 'About You', fields: [field('about_you', 'Tell us about yourself', 'textarea')] }
];
const forms = {
  internship: commonApplication,
  counselling: commonApplication,
  volunteer: [
    { title: 'Personal Details', fields: personal },
    { title: 'Contact & Address', fields: contact },
    { title: 'Education & Skills', fields: education },
    { title: 'Seva Preferences', fields: [
      field('interests', 'Areas of Interest', 'multiselect', { options: interests }),
      field('additional_notes', 'Anything else you would like to tell us?', 'textarea'),
      field('consent', 'I wish to serve the Manch and accept its resolves. The information given above is correct.',
        'checkbox', { required: true })
    ] }
  ]
};

function validateApplication(formType, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'application must be a JSON object' };
  }

  const details = {};
  for (const { fields } of forms[formType]) {
    for (const { name, type, options, required } of fields) {
      const raw = Object.hasOwn(input, name) ? input[name] : undefined;
      const value = typeof raw === 'string' ? raw.trim() : raw;
      if (value == null || value === '') {
        if (required) return { error: name + ' is required' };
        continue;
      }
      if (type === 'checkbox' && value === true) {
        details[name] = true;
      } else if (type === 'multiselect' && Array.isArray(value) && value.every(item => options.includes(item))) {
        details[name] = [...new Set(value)];
      } else if (typeof value === 'string' && validText(type, value, options)) {
        details[name] = value;
      } else {
        return { error: 'Invalid ' + name };
      }
    }
  }
  return { details };
}

function validText(type, value, options) {
  switch (type) {
    case 'checkbox':
    case 'multiselect': return false;
    case 'select': return options.includes(value);
    case 'email': return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    case 'tel': return value.length <= 30 && /^\+?\d{7,15}$/.test(value.replace(/[\s().-]/g, ''));
    case 'pin': return /^\d{6}$/.test(value);
    case 'year': return /^(19|20)\d{2}$/.test(value) && Number(value) <= new Date().getFullYear();
    case 'percentage': return /^\d{1,3}(\.\d{1,2})?$/.test(value) && Number(value) <= 100;
    case 'date': {
      const date = new Date(value);
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(+date) &&
        date.toISOString().slice(0, 10) === value && date <= new Date();
    }
    case 'textarea': return value.length <= 4000;
    default: return value.length <= 200;
  }
}

function profileDefaults(formType, user) {
  const profile = {
    full_name: user.name, mobile: user.mobile, email: user.user_email_id,
    address: user.address, state: user.state, district: user.district, pin_code: user.pincode
  };
  const defaults = {};
  for (const { fields } of forms[formType]) {
    for (const { name, type, options } of fields) {
      const value = profile[name]?.trim?.();
      if (value && validText(type, value, options)) defaults[name] = value;
    }
  }
  return defaults;
}

module.exports = { forms, states, validateApplication, profileDefaults };
