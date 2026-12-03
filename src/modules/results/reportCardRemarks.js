const administratorRemarks = [
  "Keep working steadily and maintain a positive attitude.",
  "Continue to build on the progress made this term.",
  "Regular revision will help strengthen understanding.",
  "Stay focused and complete assignments consistently.",
  "Consistent effort will support further progress.",
  "Continue to participate and ask questions when needed.",
  "Practise regularly and review lessons after class.",
  "A steady approach to learning is encouraged.",
  "Continue developing confidence in class work.",
  "Maintain good attendance and a positive approach to learning.",
  "Keep working toward your learning goals.",
  "Regular study will help you continue to improve.",
];

function remarkForResultId(resultId) {
  const index = Math.abs(Number(resultId)) % administratorRemarks.length;
  return administratorRemarks[index];
}

module.exports = { administratorRemarks, remarkForResultId };
