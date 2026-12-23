// Seeded once, when the courses table is empty. Sessions: [weekday (0 = Sunday), start, end]
export const COURSES = [
  { code: 'CS301', title: 'Cloud Computing', instructor: 'Dr. Helen Marsh', room: 'Lab 2', credits: 3,
    sessions: [[1, '09:00', '10:30'], [3, '09:00', '10:30']] },
  { code: 'CS210', title: 'Database Systems', instructor: 'Prof. Omar Siddiqui', room: 'Room 114', credits: 4,
    sessions: [[1, '11:00', '12:30'], [4, '11:00', '12:30']] },
  { code: 'CS225', title: 'Web Development', instructor: 'Dr. Lena Fischer', room: 'Lab 1', credits: 3,
    sessions: [[2, '09:00', '10:30'], [4, '09:00', '10:30']] },
  { code: 'CS330', title: 'Computer Networks', instructor: 'Prof. Daniel Osei', room: 'Room 207', credits: 3,
    sessions: [[2, '13:00', '14:30'], [5, '09:00', '10:30']] },
  { code: 'CS340', title: 'Information Security', instructor: 'Dr. Priya Raman', room: 'Room 118', credits: 3,
    sessions: [[3, '13:00', '14:30'], [5, '11:00', '12:30']] },
  { code: 'MA202', title: 'Probability and Statistics', instructor: 'Dr. Tomas Rivera', room: 'Hall B', credits: 4,
    sessions: [[1, '14:00', '15:30'], [3, '15:00', '16:30']] },
];
