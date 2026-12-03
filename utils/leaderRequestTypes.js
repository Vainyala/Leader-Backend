const MP_REQUEST_TYPES = ['grievance', 'appeal', 'complaint'];
const OTHER_REQUEST_TYPES = ['request', 'per_sugg', 'pub_sugg'];

function getRequestTypes(isMemberOfParliament) {
  return isMemberOfParliament === true ? MP_REQUEST_TYPES : OTHER_REQUEST_TYPES;
}

function getLeaderRequestSettings(isMemberOfParliament) {
  return {
    is_member_of_parliament: isMemberOfParliament === true,
    enabled_request_types: ['appointment', ...getRequestTypes(isMemberOfParliament)]
  };
}

module.exports = { getRequestTypes, getLeaderRequestSettings };
