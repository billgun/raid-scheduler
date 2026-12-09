using System.Net;
using RaidScheduler.Core;

namespace RaidScheduler.Tests;

public class SignInClientTests
{
    const string Token = "SESSIONTOKEN";

    static (ApiClient client, FakeHandler handler) Make(string token = Token, long? staticId = 7)
    {
        var h = new FakeHandler();
        return (new ApiClient(new HttpClient(h), () => ("https://x.test", token, staticId)), h);
    }

    [Fact]
    public async Task StartLoginPostsWithoutTokenOrStatic()
    {
        var (c, h) = Make(token: "");
        h.Body = """{"loginId":"abc","url":"https://x.test/auth/login/abc"}""";
        var r = await c.StartLoginAsync();
        Assert.True(r.Ok);
        Assert.Equal(("POST", "https://x.test/auth/start"), (h.Method, h.Url));
        Assert.Null(h.Authorization);
        Assert.Null(h.StaticHeader);
        Assert.Equal(new LoginStart("abc", "https://x.test/auth/login/abc"), r.Value);
    }

    [Fact]
    public async Task ExchangeSendsTheCodeAsTypedAndParsesTheSession()
    {
        var (c, h) = Make(token: "");
        h.Body = """{"token":"tok","displayName":"Alex"}""";
        var r = await c.ExchangeCodeAsync("abc", " k7m2-9xq4 ");
        Assert.Equal(("POST", "https://x.test/auth/exchange"), (h.Method, h.Url));
        Assert.Equal("""{"loginId":"abc","code":" k7m2-9xq4 "}""", h.RequestBody);
        Assert.Null(h.Authorization);
        Assert.Null(h.StaticHeader);
        Assert.Equal(new SessionResponse("tok", "Alex"), r.Value);
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest, """{"error":"invalid_code","message":"That code is wrong. Check it and try again."}""", "invalid_code")]
    [InlineData(HttpStatusCode.Gone, """{"error":"login_expired","message":"This sign-in has expired. Start again."}""", "login_expired")]
    public async Task ExchangeMapsTheWorkersErrors(HttpStatusCode status, string body, string code)
    {
        var (c, h) = Make(token: "");
        h.Status = status;
        h.Body = body;
        var r = await c.ExchangeCodeAsync("abc", "x");
        Assert.Equal(((int)status, code), (r.Error!.Status, r.Error.Code));
    }

    [Fact]
    public async Task GetStaticsSendsTheTokenButNoStatic()
    {
        var (c, h) = Make();
        h.Body = """{"statics":[{"groupId":2,"name":"Alpha","joined":true},{"groupId":3,"name":"Static 3","joined":false}]}""";
        var r = await c.GetStaticsAsync();
        Assert.Equal(("GET", "https://x.test/api/statics"), (h.Method, h.Url));
        Assert.Equal("Bearer " + Token, h.Authorization);
        Assert.Null(h.StaticHeader);
        Assert.Equal(2, r.Value!.Statics.Count);
        Assert.Equal(new StaticInfo(3, "Static 3", false), r.Value.Statics[1]);
    }

    [Fact]
    public async Task JoinPostsToTheGroupWithoutStatic()
    {
        var (c, h) = Make();
        h.Body = """{"groupId":3,"name":"Static 3","joined":true}""";
        var r = await c.JoinStaticAsync(3);
        Assert.Equal(("POST", "https://x.test/api/statics/3/join"), (h.Method, h.Url));
        Assert.Null(h.StaticHeader);
        Assert.True(r.Value!.Joined);
    }

    [Theory]
    [InlineData(false, "/auth/signout")]
    [InlineData(true, "/auth/signout-all")]
    public async Task SignOutVariantsPostWithTokenOnly(bool everywhere, string path)
    {
        var (c, h) = Make();
        h.Body = everywhere ? """{"ok":true,"signedOut":2}""" : """{"ok":true}""";
        var r = everywhere ? await c.SignOutEverywhereAsync() : await c.SignOutAsync();
        Assert.True(r.Ok);
        Assert.Equal(("POST", "https://x.test" + path), (h.Method, h.Url));
        Assert.Equal("Bearer " + Token, h.Authorization);
        Assert.Null(h.StaticHeader);
    }

    [Fact]
    public async Task TokenRequiredCallsNeedASignIn()
    {
        var (c, h) = Make(token: "");
        Assert.Equal("not_configured", (await c.GetStaticsAsync()).Error!.Code);
        Assert.Equal("not_configured", (await c.SignOutAsync()).Error!.Code);
        Assert.Equal(0, h.RequestCount);
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"loginId":"a"}""")]
    [InlineData("""{"token":"t"}""")]
    [InlineData("""{"statics":null}""")]
    public async Task MissingFieldsAreBadResponse(string body)
    {
        var (c, h) = Make();
        h.Body = body;
        Assert.Equal("bad_response", (await c.StartLoginAsync()).Error?.Code ?? "ok");
        Assert.Equal("bad_response", (await c.ExchangeCodeAsync("a", "b")).Error?.Code ?? "ok");
        Assert.Equal("bad_response", (await c.GetStaticsAsync()).Error?.Code ?? "ok");
        Assert.Equal("bad_response", (await c.JoinStaticAsync(1)).Error?.Code ?? "ok");
    }

    [Fact]
    public async Task TheTokenNeverAppearsInErrors()
    {
        var (c, h) = Make();
        h.Throw = new HttpRequestException("boom " + Token);
        var r = await c.GetStaticsAsync();
        Assert.DoesNotContain(Token, r.Error!.Message);
        h.Throw = null;
        h.Status = HttpStatusCode.Unauthorized;
        h.Body = """{"error":"unauthorized","message":"Not signed in."}""";
        var r2 = await c.SignOutEverywhereAsync();
        Assert.DoesNotContain(Token, r2.Error!.Message);
        Assert.DoesNotContain(Token, ErrorText.Describe(r2.Error));
    }
}
